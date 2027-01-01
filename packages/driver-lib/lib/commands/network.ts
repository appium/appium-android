import {util} from '@appium/support';
import type {WifiState} from 'appium-adb';
import {errors} from 'appium/driver.js';
import {ConditionUnmetError, waitForCondition} from 'asyncbox';

import type {AndroidDriverConstraints} from '../capabilities/constraints.js';
import type {AndroidDriver} from '../driver.js';
import type {ServiceType, GetConnectivityResult} from './types.js';

declare module '../driver.js' {
  interface AndroidDriver<C extends AndroidDriverConstraints> {
    getNetworkConnection(...args: Parameters<typeof getNetworkConnection>): ReturnType<typeof getNetworkConnection>;
    isWifiOn(...args: Parameters<typeof isWifiOn>): ReturnType<typeof isWifiOn>;
    mobileGetConnectivity(...args: Parameters<typeof mobileGetConnectivity>): ReturnType<typeof mobileGetConnectivity>;
    mobileSetConnectivity(...args: Parameters<typeof mobileSetConnectivity>): ReturnType<typeof mobileSetConnectivity>;
    setNetworkConnection(...args: Parameters<typeof setNetworkConnection>): ReturnType<typeof setNetworkConnection>;
    setWifiState(...args: Parameters<typeof setWifiState>): ReturnType<typeof setWifiState>;
    setDataState(...args: Parameters<typeof setDataState>): ReturnType<typeof setDataState>;
    toggleData(...args: Parameters<typeof toggleData>): ReturnType<typeof toggleData>;
    toggleFlightMode(...args: Parameters<typeof toggleFlightMode>): ReturnType<typeof toggleFlightMode>;
    toggleWiFi(...args: Parameters<typeof toggleWiFi>): ReturnType<typeof toggleWiFi>;
  }
}

const AIRPLANE_MODE_MASK = 0b001;
const WIFI_MASK = 0b010;
const DATA_MASK = 0b100;
const WIFI_KEY_NAME = 'wifi';
const DATA_KEY_NAME = 'data';
const AIRPLANE_MODE_KEY_NAME = 'airplaneMode';
const SUPPORTED_SERVICE_NAMES: ServiceType[] = [WIFI_KEY_NAME, DATA_KEY_NAME, AIRPLANE_MODE_KEY_NAME];

/**
 * Gets the current network connection state.
 *
 * @returns Promise that resolves to a number representing the network connection state.
 * The value is a bitmask where:
 * - Bit 0 (0b001) = Airplane mode
 * - Bit 1 (0b010) = Wi-Fi
 * - Bit 2 (0b100) = Data connection
 */
export async function getNetworkConnection(this: AndroidDriver): Promise<number> {
  this.log.info('Getting network connection');
  const airplaneModeOn = await this.adb.isAirplaneModeOn();
  let connection = airplaneModeOn ? AIRPLANE_MODE_MASK : 0;

  // no need to check anything else if we are in airplane mode
  if (!airplaneModeOn) {
    const wifiOn = await this.isWifiOn();
    connection |= wifiOn ? WIFI_MASK : 0;
    const dataOn = await this.adb.isDataOn();
    connection |= dataOn ? DATA_MASK : 0;
  }

  return connection;
}

/**
 * Checks if Wi-Fi is enabled.
 *
 * @returns Promise that resolves to `true` if Wi-Fi is enabled, `false` otherwise.
 */
export async function isWifiOn(this: AndroidDriver): Promise<boolean> {
  return await this.adb.isWifiOn();
}

/**
 * Sets the connectivity state for Wi-Fi, data, and/or airplane mode.
 *
 * @since Android 12 (only real devices, emulators work in all APIs)
 * @param wifi Either to enable or disable Wi-Fi.
 * An unset value means to not change the state for the given service.
 * @param data Either to enable or disable mobile data connection.
 * An unset value means to not change the state for the given service.
 * @param airplaneMode Either to enable to disable the Airplane Mode.
 * An unset value means to not change the state for the given service.
 * @returns Promise that resolves when the connectivity state is set.
 * @throws {errors.InvalidArgumentError} If none of the options are provided.
 * @throws {Error} If Wi-Fi is still off after enabling it together with airplane mode.
 */
export async function mobileSetConnectivity(
  this: AndroidDriver,
  wifi?: boolean,
  data?: boolean,
  airplaneMode?: boolean,
): Promise<void> {
  if (wifi === undefined && data === undefined && airplaneMode === undefined) {
    throw new errors.InvalidArgumentError(
      `Either one of ${JSON.stringify(SUPPORTED_SERVICE_NAMES)} options must be provided`,
    );
  }

  // ensureWifiState reads the Wi-Fi state itself
  const connectivityPairs: [boolean | undefined, ServiceType][] = [
    [data, DATA_KEY_NAME],
    [airplaneMode, AIRPLANE_MODE_KEY_NAME],
  ];
  const services = connectivityPairs.reduce<ServiceType[]>((acc, [value, key]) => {
    if (value !== undefined) {
      acc.push(key);
    }
    return acc;
  }, []);
  const currentState = await this.mobileGetConnectivity(services);
  const shouldChangeAirplaneMode = airplaneMode !== undefined && currentState.airplaneMode !== Boolean(airplaneMode);
  if (shouldChangeAirplaneMode) {
    await this.adb.setAirplaneMode(airplaneMode);
    if ((await this.adb.getApiLevel()) < 30) {
      await this.adb.broadcastAirplaneMode(airplaneMode);
    }
  }
  const setters: Promise<any>[] = [];
  if (wifi !== undefined) {
    setters.push(ensureWifiState.call(this, Boolean(wifi), shouldChangeAirplaneMode && Boolean(airplaneMode)));
  }
  if (data !== undefined && currentState.data !== Boolean(data)) {
    setters.push(this.setDataState(data));
  }
  if (setters.length > 0) {
    await Promise.all(setters);
  }
}

/**
 * Gets the connectivity state for one or more services.
 *
 * @param services One or more services to get the connectivity for.
 * @returns Promise that resolves to an object containing the connectivity state for the requested services.
 * @throws {errors.InvalidArgumentError} If any of the provided service names are not supported.
 */
export async function mobileGetConnectivity(
  this: AndroidDriver,
  services: ServiceType[] | ServiceType = SUPPORTED_SERVICE_NAMES,
): Promise<GetConnectivityResult> {
  const svcs = Array.isArray(services) ? services : [services];
  const unsupportedServices = svcs.filter((svc) => !SUPPORTED_SERVICE_NAMES.includes(svc));
  if (unsupportedServices.length > 0) {
    throw new errors.InvalidArgumentError(
      `${util.pluralize('Service name', unsupportedServices.length, false)} ${unsupportedServices.join(', ')} ` +
        `${unsupportedServices.length === 1 ? 'is' : 'are'} not known. Only the following services are ` +
        `suported: ${SUPPORTED_SERVICE_NAMES.join(', ')}`,
    );
  }

  const [wifi, data, airplaneMode] = await Promise.all([
    svcs.includes(WIFI_KEY_NAME) ? this.adb.isWifiOn() : Promise.resolve(undefined),
    svcs.includes(DATA_KEY_NAME) ? this.adb.isDataOn() : Promise.resolve(undefined),
    svcs.includes(AIRPLANE_MODE_KEY_NAME) ? this.adb.isAirplaneModeOn() : Promise.resolve(undefined),
  ]);
  const result: GetConnectivityResult = {};
  if (wifi !== undefined) {
    result.wifi = Boolean(wifi);
  }
  if (data !== undefined) {
    result.data = Boolean(data);
  }
  if (airplaneMode !== undefined) {
    result.airplaneMode = Boolean(airplaneMode);
  }
  return result;
}

/**
 * Sets the network connection state using a bitmask.
 *
 * @since Android 12 (only real devices, emulators work in all APIs)
 * @param type A number representing the desired network connection state.
 * The value is a bitmask where:
 * - Bit 0 (0b001) = Airplane mode
 * - Bit 1 (0b010) = Wi-Fi
 * - Bit 2 (0b100) = Data connection
 * @returns Promise that resolves to the current network connection state after the change.
 * @throws {Error} If Wi-Fi is still off after enabling it together with airplane mode.
 */
export async function setNetworkConnection(this: AndroidDriver, type: number): Promise<number> {
  this.log.info('Setting network connection');
  // decode the input
  const shouldEnableAirplaneMode = (type & AIRPLANE_MODE_MASK) !== 0;
  const shouldEnableWifi = (type & WIFI_MASK) !== 0;
  const shouldEnableDataConnection = (type & DATA_MASK) !== 0;

  const currentState = await this.getNetworkConnection();
  const isAirplaneModeEnabled = (currentState & AIRPLANE_MODE_MASK) !== 0;
  const shouldChangeAirplaneMode = shouldEnableAirplaneMode !== isAirplaneModeEnabled;

  if (shouldChangeAirplaneMode) {
    await this.adb.setAirplaneMode(shouldEnableAirplaneMode);
    if ((await this.adb.getApiLevel()) < 30) {
      await this.adb.broadcastAirplaneMode(shouldEnableAirplaneMode);
    }
  } else {
    this.log.info(
      `Not changing airplane mode, since it is already ${shouldEnableAirplaneMode ? 'enabled' : 'disabled'}`,
    );
  }

  // The current state has no Wi-Fi and data bits in airplane mode
  const isWiFiEnabled = isAirplaneModeEnabled ? await this.adb.isWifiOn() : (currentState & WIFI_MASK) !== 0;
  // Changing airplane mode may change Wi-Fi, also after this command has read its state
  const shouldChangeWifi = shouldChangeAirplaneMode || shouldEnableWifi !== isWiFiEnabled;
  // When leaving airplane mode, isDataOn() can return a stale true on multi-SIM phones,
  // so always enable data when requested and only check isDataOn() to decide about disabling
  const shouldChangeDataConnection =
    !shouldEnableAirplaneMode &&
    (isAirplaneModeEnabled
      ? shouldEnableDataConnection || (await this.adb.isDataOn())
      : shouldEnableDataConnection !== ((currentState & DATA_MASK) !== 0));

  if (!shouldChangeWifi && !shouldChangeDataConnection) {
    this.log.info('Not changing data connection/Wi-Fi states, since they are already set to expected values');
    return currentState;
  }

  if (shouldChangeWifi) {
    await ensureWifiState.call(this, shouldEnableWifi, shouldChangeAirplaneMode && shouldEnableAirplaneMode);
  } else {
    this.log.info(`Not changing Wi-Fi state, since it is already ${shouldEnableWifi ? 'enabled' : 'disabled'}`);
  }

  if (shouldEnableAirplaneMode) {
    this.log.info('Not changing data connection state, because airplane mode is enabled');
  } else if (!shouldChangeDataConnection) {
    this.log.info(
      `Not changing data connection state, since it is already ` +
        `${shouldEnableDataConnection ? 'enabled' : 'disabled'}`,
    );
  } else {
    await this.setDataState(shouldEnableDataConnection);
  }

  return await this.getNetworkConnection();
}

/**
 * Sets the Wi-Fi state.
 *
 * @since Android 12 (only real devices, emulators work in all APIs)
 * @param isOn `true` to enable Wi-Fi, `false` to disable it.
 * @returns Promise that resolves when the Wi-Fi state is set.
 */
export async function setWifiState(this: AndroidDriver, isOn: boolean): Promise<void> {
  await this.settingsApp.setWifiState(isOn, this.isEmulator());
}

/**
 * Sets the mobile data connection state.
 *
 * @since Android 12 (only real devices, emulators work in all APIs)
 * @param isOn `true` to enable mobile data, `false` to disable it.
 * @returns Promise that resolves when the data connection state is set.
 */
export async function setDataState(this: AndroidDriver, isOn: boolean): Promise<void> {
  await this.settingsApp.setDataState(isOn, this.isEmulator());
}

/**
 * Toggles the mobile data connection state.
 *
 * @since Android 12 (only real devices, emulators work in all APIs)
 * @returns Promise that resolves when the data connection state is toggled.
 */
export async function toggleData(this: AndroidDriver): Promise<void> {
  const isOn = await this.adb.isDataOn();
  this.log.info(`Turning network data ${!isOn ? 'on' : 'off'}`);
  await this.setDataState(!isOn);
}

/**
 * Toggles the Wi-Fi state.
 *
 * @since Android 12 (only real devices, emulators work in all APIs)
 * @returns Promise that resolves when the Wi-Fi state is toggled.
 */
export async function toggleWiFi(this: AndroidDriver): Promise<void> {
  const isOn = await this.adb.isWifiOn();
  this.log.info(`Turning WiFi ${!isOn ? 'on' : 'off'}`);
  await this.setWifiState(!isOn);
}

/**
 * Toggles the airplane mode state.
 *
 * @since Android 12 (only real devices, emulators work in all APIs)
 * @returns Promise that resolves when the airplane mode state is toggled.
 */
export async function toggleFlightMode(this: AndroidDriver): Promise<void> {
  const flightMode = !(await this.adb.isAirplaneModeOn());
  this.log.info(`Turning flight mode ${flightMode ? 'on' : 'off'}`);
  await this.adb.setAirplaneMode(flightMode);
  if ((await this.adb.getApiLevel()) < 30) {
    await this.adb.broadcastAirplaneMode(flightMode);
  }
}

/**
 * Makes sure Wi-Fi is in the given state and stays there.
 *
 * @param isOn The requested Wi-Fi state.
 * @param isEnteringAirplaneMode Whether airplane mode has just been enabled. Android applies it
 * asynchronously, so Wi-Fi only stays on if it is enabled after that.
 */
async function ensureWifiState(this: AndroidDriver, isOn: boolean, isEnteringAirplaneMode: boolean): Promise<void> {
  const isDone = (state: WifiState): boolean =>
    isOn ? state === 'enabledInAirplaneMode' || (state === 'enabled' && !isEnteringAirplaneMode) : state === 'disabled';

  if (isDone(await this.adb.getWifiState())) {
    this.log.info(`Not changing Wi-Fi state, since it is already ${isOn ? 'enabled' : 'disabled'}`);
    return;
  }
  if (isEnteringAirplaneMode && !this.isEmulator() && (await this.adb.getApiLevel()) < 30) {
    this.log.warn(
      `Not ${isOn ? 'enabling' : 'disabling'} Wi-Fi, because this Android version may refuse it in airplane mode`,
    );
    return;
  }

  await this.setWifiState(isOn);
  if (!isOn || !isEnteringAirplaneMode) {
    return;
  }
  try {
    await waitForCondition(
      async () => {
        const state = await this.adb.getWifiState();
        if (state === 'disabled' || state === 'disabledByAirplaneMode') {
          await this.setWifiState(true);
        }
        return isDone(state);
      },
      {waitMs: 5000, intervalMs: 300},
    );
  } catch (e) {
    if (!ConditionUnmetError.is(e)) {
      throw e;
    }
    // Airplane mode does not affect Wi-Fi on some devices, so it is enough if Wi-Fi is on
    if (!(await this.adb.isWifiOn())) {
      throw new Error('Wi-Fi is still off after enabling it in airplane mode', {cause: e});
    }
  }
}
