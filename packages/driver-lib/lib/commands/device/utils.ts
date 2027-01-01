import path from 'node:path';

import {fs, tempDir, util} from '@appium/support';
import {ADB} from 'appium-adb';
import type {BaseDriver} from 'appium/driver.js';
import {retryInterval} from 'asyncbox';
import {path as SETTINGS_APK_PATH, SETTINGS_HELPER_ID, UNICODE_IME, EMPTY_IME} from 'io.appium.settings';
import type {SettingsApp} from 'io.appium.settings';

import type {AndroidDriverConstraints} from '../../capabilities/constraints.js';
import {ADB_LISTEN_ALL_NETWORK_FEATURE} from '../../utils.js';
import {MOCK_APP_IDS_STORE} from '../constants.js';
import {prepareEmulatorForImageInjection} from './image-injection-config.js';

const HELPER_APP_INSTALL_RETRIES = 3;
const HELPER_APP_INSTALL_RETRY_DELAY_MS = 5000;
// Restrict characters to valid IANA TZ identifiers; this whitelist also keeps
// zoneName safe when adb shell re-parses the joined command string on device.
const IANA_TIME_ZONE_PATTERN = /^[A-Z][A-Za-z0-9_+-]{0,31}(?:\/[A-Z][A-Za-z0-9_+-]{0,31}){0,2}$/;

/** What these helpers need from the driver. */
type DeviceHost = Pick<BaseDriver<AndroidDriverConstraints>, 'log' | 'opts' | 'assertFeatureEnabled'> & {
  adb: ADB;
  settingsApp: SettingsApp;
  isEmulator(): boolean;
  getAdbHost(): string | undefined;
};

/**
 * Requires that the current device is an emulator, throwing an error if not.
 *
 * @param errMsg - Error message to throw if not an emulator
 * @throws {Error} If the device is not an emulator
 */
export function requireEmulator(this: DeviceHost, errMsg: string): void {
  if (!this.isEmulator()) {
    throw this.log.errorWithException(errMsg);
  }
}

/**
 * Ensures the network speed value is valid, returning the default if not.
 *
 * @param networkSpeed - The network speed value to validate
 * @returns The validated network speed value
 */
export function ensureNetworkSpeed(this: DeviceHost, networkSpeed: string): string {
  if (networkSpeed.toUpperCase() in this.adb.NETWORK_SPEED) {
    return networkSpeed;
  }
  this.log.warn(
    `Wrong network speed param '${networkSpeed}', using default: ${this.adb.NETWORK_SPEED.FULL}. ` +
      `Supported values: ${Object.values(this.adb.NETWORK_SPEED).join(', ')}`,
  );
  return this.adb.NETWORK_SPEED.FULL;
}

/**
 * Prepares AVD arguments based on options.
 *
 * @returns An array of AVD arguments
 */
export function prepareAvdArgs(this: DeviceHost): string[] {
  const {networkSpeed, isHeadless, avdArgs} = this.opts;
  const result: string[] = [];
  if (avdArgs) {
    if (Array.isArray(avdArgs)) {
      result.push(...avdArgs);
    } else if (typeof avdArgs === 'string') {
      result.push(...util.shellParse(avdArgs).filter((entry): entry is string => typeof entry === 'string'));
    }
  }
  if (networkSpeed) {
    result.push('-netspeed', ensureNetworkSpeed.bind(this)(networkSpeed));
  }
  if (isHeadless) {
    result.push('-no-window');
  }
  return result;
}

/**
 * Prepares and launches an emulator with the specified AVD name.
 *
 * @param adb - The ADB instance to use
 */
export async function prepareEmulator(this: DeviceHost, adb: ADB): Promise<void> {
  const {
    avd,
    avdEnv: env,
    language,
    locale: country,
    avdLaunchTimeout: launchTimeout,
    avdReadyTimeout: readyTimeout,
  } = this.opts;
  if (!avd) {
    throw new Error('Cannot launch AVD without AVD name');
  }

  const avdName = avd.replace('@', '');
  let isEmulatorRunning = true;
  try {
    // This API implicitly modifies curDeviceId and emulatorPort properties of the adb instance
    await adb.getRunningAVDWithRetry(avdName, 5000);
  } catch (e) {
    const err = e as Error;
    this.log.debug(`Emulator '${avdName}' is not running: ${err.message}`);
    isEmulatorRunning = false;
  }
  const args = prepareAvdArgs.bind(this)();
  if (isEmulatorRunning) {
    if ((await prepareEmulatorForImageInjection.bind(this)(adb.sdkRoot as string)) || args.includes('-wipe-data')) {
      this.log.debug(`Killing '${avdName}'`);
      await adb.killEmulator(avdName);
    } else {
      this.log.debug('Not launching AVD because it is already running.');
      return;
    }
  }
  await adb.launchAVD(avd, {
    args,
    env,
    language,
    country,
    launchTimeout,
    readyTimeout,
  });
}

/**
 * Creates a base ADB instance with options from driver configuration.
 *
 * @returns A configured ADB instance
 */
export async function createBaseADB(this: DeviceHost): Promise<ADB> {
  // filter out any unwanted options sent in
  // this list should be updated as ADB takes more arguments
  const {
    adbPort,
    suppressKillServer,
    clearDeviceLogsOnStart,
    adbExecTimeout,
    useKeystore,
    keystorePath,
    keystorePassword,
    keyAlias,
    keyPassword,
    remoteAppsCacheLimit,
    buildToolsVersion,
    allowOfflineDevices,
    allowDelayAdb,
    adbListenAllNetwork,
  } = this.opts ?? {};

  if (adbListenAllNetwork) {
    this.assertFeatureEnabled(ADB_LISTEN_ALL_NETWORK_FEATURE);
  }

  return await ADB.createADB({
    adbPort,
    suppressKillServer,
    remoteAdbHost: this.getAdbHost(),
    clearDeviceLogsOnStart,
    adbExecTimeout,
    useKeystore,
    keystorePath,
    keystorePassword,
    keyAlias,
    keyPassword,
    remoteAppsCacheLimit,
    buildToolsVersion,
    allowOfflineDevices,
    allowDelayAdb,
    listenAllNetwork: adbListenAllNetwork,
  });
}

/**
 * Pushes and installs the settings app on the device.
 *
 * @param throwIfError - Whether to throw an error if installation fails
 */
export async function pushSettingsApp(this: DeviceHost, throwIfError: boolean): Promise<void> {
  this.log.debug('Pushing settings apk to the device...');

  try {
    // Sometimes adb push or adb instal take more time than expected to install an app
    // e.g. https://github.com/appium/io.appium.settings/issues/40#issuecomment-476593174
    await retryInterval(
      HELPER_APP_INSTALL_RETRIES,
      HELPER_APP_INSTALL_RETRY_DELAY_MS,
      async () =>
        await this.adb.installOrUpgrade(SETTINGS_APK_PATH, SETTINGS_HELPER_ID, {
          grantPermissions: true,
        }),
    );
  } catch (err) {
    const error = err as Error;
    if (throwIfError) {
      throw error;
    }

    this.log.warn(
      `Ignored error while installing '${SETTINGS_APK_PATH}': ` +
        `'${error.message}'. Features that rely on this helper ` +
        'require the apk such as toggle WiFi and getting location ' +
        'will raise an error if you try to use them.',
    );
  }

  // Reinstall would stop the settings helper process anyway, so
  // there is no need to continue if the application is still running
  if (await this.settingsApp.isRunningInForeground()) {
    this.log.debug(`${SETTINGS_HELPER_ID} is already running. There is no need to reset its permissions.`);
    return;
  }

  try {
    await Promise.all([
      this.settingsApp.adjustNotificationsPermissions(),
      this.settingsApp.adjustMediaProjectionServicePermissions(),
    ]);
  } catch (e) {
    const err = e as Error;
    this.log.debug(err.stack);
  }

  // launch io.appium.settings app due to settings failing to be set
  // if the app is not launched prior to start the session
  // see https://github.com/appium/appium/issues/8957
  try {
    await this.settingsApp.requireRunning({
      timeout: this.isEmulator() ? 30000 : 5000,
    });
  } catch (err) {
    const error = err as Error;
    this.log.debug(error.stack);
    if (throwIfError) {
      throw error;
    }
  }
}

/**
 * Initializes Unicode keyboard support.
 *
 * @deprecated
 * @returns The default IME identifier that was active before
 */
export async function initUnicodeKeyboard(this: DeviceHost): Promise<string | null> {
  this.log.debug('Enabling Unicode keyboard support');

  // get the default IME so we can return back to it later if we want
  const defaultIME = await this.adb.defaultIME();

  this.log.debug(`Unsetting previous IME ${defaultIME}`);
  this.log.debug(`Setting IME to '${UNICODE_IME}'`);
  await this.adb.enableIME(UNICODE_IME);
  await this.adb.setIME(UNICODE_IME);
  return defaultIME;
}

/**
 * Hides the on-screen keyboard completely by setting an empty IME.
 */
export async function hideKeyboardCompletely(this: DeviceHost): Promise<void> {
  this.log.debug(`Hiding the on-screen keyboard by setting IME to '${EMPTY_IME}'`);
  await this.adb.enableIME(EMPTY_IME);
  await this.adb.setIME(EMPTY_IME);
}

/**
 * Sets the mock location permission for a specific app.
 *
 * @param appId The application package identifier.
 * @returns Promise that resolves when the mock location permission is set.
 */
export async function setMockLocationApp(this: DeviceHost, appId: string): Promise<void> {
  try {
    await this.adb.shell(['appops', 'set', appId, 'android:mock_location', 'allow']);
  } catch (err) {
    this.log.warn(`Unable to set mock location for app '${appId}': ${(err as Error).message}`);
    return;
  }
  try {
    let pkgIds: string[] = [];
    if (await this.adb.fileExists(MOCK_APP_IDS_STORE)) {
      try {
        pkgIds = JSON.parse(await this.adb.shell(['cat', MOCK_APP_IDS_STORE]));
      } catch {}
    }
    if (pkgIds.includes(appId)) {
      return;
    }
    pkgIds.push(appId);
    const tmpRoot = await tempDir.openDir();
    const srcPath = path.posix.join(tmpRoot, path.posix.basename(MOCK_APP_IDS_STORE));
    try {
      await fs.writeFile(srcPath, JSON.stringify(pkgIds), 'utf8');
      await this.adb.push(srcPath, MOCK_APP_IDS_STORE);
    } finally {
      await fs.rimraf(tmpRoot);
    }
  } catch (e) {
    this.log.warn(`Unable to persist mock location app id '${appId}': ${(e as Error).message}`);
  }
}

/**
 * Adjusts the device time zone.
 *
 * Host-side validation checks that `zoneName` matches the IANA character whitelist
 * and is recognized by the host's ICU database; full case sensitivity and device
 * tzdata support are left to Android, and a warning is logged if the device reports
 * a different time zone after applying the setting.
 *
 * @param zoneName The case-sensitive IANA time zone identifier expected by Android
 *   (e.g., 'America/New_York', 'Europe/London', 'UTC').
 * @returns Promise that resolves when the time zone is set.
 * @throws {Error} If the time zone identifier is not recognized by the host ICU database.
 */
export async function adjustTimeZone(this: DeviceHost, zoneName: string): Promise<void> {
  if (!isValidTimeZone(zoneName)) {
    throw new Error(
      `The provided time zone identifier '${zoneName}' is not known. ` +
        `Please choose a valid TZ identifier from https://en.wikipedia.org/wiki/List_of_tz_database_time_zones`,
    );
  }
  this.log.info(`Setting the device time zone to '${zoneName}'`);
  // The magic number '3' depends on the actual ordering of methods in
  // the IAlarmManager interface and might be a subject of change between
  // different Android API versions.
  // See, for example,
  // https://cs.android.com/android/platform/superproject/+/master:frameworks/base/apex/jobscheduler/framework/java/android/app/IAlarmManager.aidl;l=1?q=IAlarmManager
  await this.adb.shell(['service', 'call', 'alarm', '3', 's16', zoneName]);
  try {
    const currentZone = (await this.adb.getTimeZone())?.trim();
    if (currentZone && currentZone !== zoneName) {
      this.log.warn(
        `The device time zone is '${currentZone}' after requesting '${zoneName}'. ` +
          `The device may not recognize '${zoneName}' or may have normalized it to another identifier`,
      );
    }
  } catch (e) {
    this.log.debug(`Unable to verify the device time zone after setting it: ${(e as Error).message}`);
  }
}

// #region Internal helpers

function isValidTimeZone(zoneName: string): boolean {
  if (typeof zoneName !== 'string' || !IANA_TIME_ZONE_PATTERN.test(zoneName)) {
    return false;
  }
  try {
    // ICU validates known IANA names and aliases without enforcing full casing;
    // exact casing and device tzdata support are checked via getTimeZone() afterward.
    new Intl.DateTimeFormat(undefined, {timeZone: zoneName});
    return true;
  } catch {
    return false;
  }
}

// #endregion
