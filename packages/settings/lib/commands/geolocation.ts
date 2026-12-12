import {SubProcess} from 'teen_process';

import type {SettingsApp} from '../client.js';
import {LOCATION_SERVICE, LOCATION_RECEIVER, LOCATION_RETRIEVAL_ACTION} from '../constants.js';
import {LOG_PREFIX} from '../logger.js';
import type {Location} from './types.js';

const DEFAULT_SATELLITES_COUNT = 12;
const DEFAULT_ALTITUDE = 0.0;
const LOCATION_TRACKER_TAG = 'LocationTracker';
const GPS_CACHE_REFRESHED_LOGS = [
  'The current location has been successfully retrieved from Play Services',
  'The current location has been successfully retrieved from Location Manager',
];

const GPS_COORDINATES_PATTERN = /data="(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)"/;

/**
 * Emulate geolocation coordinates on the device under test.
 * Emulators get the position via the emulator console, which also applies the optional
 * `altitude`, `satellites` and `speed` values. Real devices get it mocked by the Settings app,
 * which also applies the optional `altitude`, `speed`, `bearing` and `accuracy` values.
 *
 * @param location - Location object containing coordinates and optional metadata
 * @param isEmulator - Set it to true if the device under test is an emulator rather than a real device
 * @throws {Error} If required location values are missing or invalid
 */
export async function setGeoLocation(this: SettingsApp, location: Location, isEmulator = false): Promise<void> {
  const formatLocationValue = (valueName: keyof Location, isRequired = true): string | null => {
    const value = location[valueName];
    if (value === null || value === undefined) {
      if (isRequired) {
        throw new Error(`${valueName} must be provided`);
      }
      return null;
    }
    const floatValue = parseFloat(String(value));
    if (!isNaN(floatValue)) {
      // Native ceil to 5 decimals
      return `${Math.ceil(floatValue * 1e5) / 1e5}`;
    }
    if (isRequired) {
      throw new Error(`${valueName} is expected to be a valid float number. '${value}' is given instead`);
    }
    return null;
  };
  const longitude = formatLocationValue('longitude') as string;
  const latitude = formatLocationValue('latitude') as string;
  const altitude = formatLocationValue('altitude', false);
  const speed = formatLocationValue('speed', false);
  const bearing = formatLocationValue('bearing', false);
  const accuracy = formatLocationValue('accuracy', false);
  if (isEmulator) {
    const args: string[] = [longitude, latitude];
    if (altitude != null) {
      args.push(altitude);
    }
    const satellites = parseInt(`${location.satellites}`, 10);
    if (!Number.isNaN(satellites) && satellites > 0 && satellites <= 12) {
      if (args.length < 3) {
        args.push(`${DEFAULT_ALTITUDE}`);
      }
      args.push(`${satellites}`);
    }
    if (speed != null) {
      if (args.length < 3) {
        args.push(`${DEFAULT_ALTITUDE}`);
      }
      if (args.length < 4) {
        args.push(`${DEFAULT_SATELLITES_COUNT}`);
      }
      args.push(speed);
    }
    await this.adb.resetTelnetAuthToken();
    await this.adb.adbExec(['emu', 'geo', 'fix', ...args]);
    // A workaround for https://code.google.com/p/android/issues/detail?id=206180
    await this.adb.adbExec(['emu', 'geo', 'fix', ...args.map((arg) => arg.replace('.', ','))]);
  } else {
    const args: string[] = ['am', 'start-foreground-service', '-e', 'longitude', longitude, '-e', 'latitude', latitude];
    if (altitude != null) {
      args.push('-e', 'altitude', altitude);
    }
    if (speed != null) {
      const speedNum = Number(speed);
      if (isNaN(speedNum) || speedNum < 0) {
        throw new Error(`${speed} is expected to be 0.0 or greater.`);
      }
      args.push('-e', 'speed', speed);
    }
    if (bearing != null) {
      const bearingNum = Number(bearing);
      if (isNaN(bearingNum) || bearingNum < 0 || bearingNum >= 360) {
        throw new Error(`${bearing} is expected to be in [0, 360) range.`);
      }
      args.push('-e', 'bearing', bearing);
    }
    if (accuracy != null) {
      const accuracyNum = Number(accuracy);
      if (isNaN(accuracyNum) || accuracyNum < 0) {
        throw new Error(`${accuracy} is expected to be 0.0 or greater.`);
      }
      args.push('-e', 'accuracy', accuracy);
    }
    args.push(LOCATION_SERVICE);
    await this.adb.shell(args);
  }
}

/**
 * Get the current cached GPS location from the device under test.
 *
 * @returns The current location
 * @throws {Error} If the current location cannot be retrieved
 */
export async function getGeoLocation(this: SettingsApp): Promise<Location> {
  const output = await this.checkBroadcast(
    ['-n', LOCATION_RECEIVER, '-a', LOCATION_RETRIEVAL_ACTION],
    'retrieve geolocation',
    true,
  );

  const match = GPS_COORDINATES_PATTERN.exec(output);
  if (!match) {
    throw new Error(`Cannot parse the actual location values from the command output: ${output}`);
  }
  const location: Location = {
    latitude: match[1],
    longitude: match[2],
    altitude: match[3],
  };
  this.log.debug(LOG_PREFIX, `Got geo coordinates: ${JSON.stringify(location)}`);
  return location;
}

/**
 * Sends an async request to refresh the GPS cache.
 * This feature only works if the device under test has
 * Google Play Services installed. In case the vanilla
 * LocationManager is used the device API level must be at
 * version 30 (Android R) or higher.
 *
 * @param timeoutMs The maximum number of milliseconds to block until GPS cache is refreshed.
 *                  Providing zero or a negative value to it skips waiting completely.
 * @throws {Error} If the GPS cache cannot be refreshed.
 */
export async function refreshGeoLocationCache(this: SettingsApp, timeoutMs = 20000): Promise<void> {
  await this.requireRunning({shouldRestoreCurrentApp: true});

  let logcatMonitor: SubProcess | undefined;
  let watcher: GpsCacheRefreshWatcher | undefined;
  if (timeoutMs > 0) {
    const cmd = [...this.adb.executable.defaultArgs, 'logcat', '-s', LOCATION_TRACKER_TAG];
    logcatMonitor = new SubProcess(this.adb.executable.path, cmd);
    watcher = watchGpsCacheRefresh(logcatMonitor, timeoutMs);
  }

  // Neither the timer nor the logcat process may outlive this call
  const stopWatching = async () => {
    watcher?.dispose();
    if (logcatMonitor?.isRunning) {
      await logcatMonitor.stop();
    }
  };
  try {
    await logcatMonitor?.start(0);
    await this.checkBroadcast(
      ['-n', LOCATION_RECEIVER, '-a', LOCATION_RETRIEVAL_ACTION, '--ez', 'forceUpdate', 'true'],
      'refresh GPS cache',
      false,
    );

    if (watcher) {
      const startMs = performance.now();
      this.log.debug(LOG_PREFIX, `Waiting up to ${timeoutMs}ms for the GPS cache to be refreshed`);
      const watchError = await watcher.promise;
      if (watchError) {
        throw watchError;
      }
      this.log.info(
        LOG_PREFIX,
        `The GPS cache has been successfully refreshed after ` + `${(performance.now() - startMs).toFixed(0)}ms`,
      );
    } else {
      this.log.info(LOG_PREFIX, 'The request to refresh the GPS cache has been sent. Skipping waiting for its result.');
    }
  } catch (e) {
    try {
      await stopWatching();
    } catch (stopError) {
      // Do not hide the actual failure of the command
      this.log.debug(LOG_PREFIX, `Cannot stop the logcat monitor: ${(stopError as Error).message}`);
    }
    throw e;
  }
  await stopWatching();
}

interface GpsCacheRefreshWatcher {
  /**
   * Resolves with `null` once logcat confirms the GPS cache refresh, or with the timeout error if the
   * monitor exits or nothing is confirmed in time. It never rejects, because the monitor may exit
   * before anything awaits it.
   */
  promise: Promise<Error | null>;
  /** Clears the timer and removes the monitor listeners */
  dispose: () => void;
}

function watchGpsCacheRefresh(monitor: SubProcess, timeoutMs: number): GpsCacheRefreshWatcher {
  const timeoutErrorMsg =
    `The GPS cache has not been refreshed within ${timeoutMs}ms timeout. ` +
    `Please make sure the device under test has Appium Settings app installed and running. ` +
    `Also, it is required that the device has Google Play Services installed or is running ` +
    `Android 10+ otherwise.`;
  const {promise, resolve} = Promise.withResolvers<Error | null>();
  const finish = (result: Error | null) => {
    dispose();
    resolve(result);
  };
  const onExit = () => finish(new Error(timeoutErrorMsg));
  const onLines = (lines: string[]) => {
    if (lines.some((line) => GPS_CACHE_REFRESHED_LOGS.some((x) => line.includes(x)))) {
      finish(null);
    }
  };
  const timer = setTimeout(() => finish(new Error(timeoutErrorMsg)), timeoutMs);
  const dispose = () => {
    clearTimeout(timer);
    monitor.off('exit', onExit);
    monitor.off('lines-stderr', onLines);
    monitor.off('lines-stdout', onLines);
  };
  monitor.on('exit', onExit);
  monitor.on('lines-stderr', onLines);
  monitor.on('lines-stdout', onLines);
  return {promise, dispose};
}
