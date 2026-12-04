import net from 'node:net';
import path from 'node:path';

import {util, fs} from '@appium/support';
import {AsyncLock, sleep} from 'asyncbox';
import * as ini from 'ini';

import type {ADB} from '../adb.js';
import {log} from '../logger.js';
import type {
  EmuInfo,
  EmuVersionInfo,
  StringRecord,
  PowerAcStates,
  Sensors,
  GsmCallActions,
  GsmSignalStrength,
  GsmVoiceStates,
  NetworkSpeed,
  ExecTelnetOptions,
  ShakeOptions,
} from './types.js';

const SHAKE_GUARD = new AsyncLock();
// m/s^2: standard gravity with a margin
const MAX_SCREEN_AXIS_AT_REST = 1.25 * 9.80665;

/**
 * Check the emulator state.
 *
 * @returns True if Emulator is visible to adb.
 */
export async function isEmulatorConnected(this: ADB): Promise<boolean> {
  const emulators = await this.getConnectedEmulators();
  return emulators.some((x) => x && x.udid === this.curDeviceId);
}

/**
 * Verify the emulator is connected.
 *
 * @throws If Emulator is not visible to adb.
 */
export async function verifyEmulatorConnected(this: ADB): Promise<void> {
  if (!(await this.isEmulatorConnected())) {
    throw new Error(`The emulator "${this.curDeviceId}" was unexpectedly disconnected`);
  }
}

/**
 * Emulate fingerprint touch event on the connected emulator.
 *
 * @param fingerprintId - The ID of the fingerprint.
 */
export async function fingerprint(this: ADB, fingerprintId: string): Promise<void> {
  if (!fingerprintId) {
    throw new Error('Fingerprint id parameter must be defined');
  }
  await this.adbExecEmu(['finger', 'touch', fingerprintId]);
}

/**
 * Change the display orientation on the connected emulator.
 * The orientation is changed (PI/2 is added) every time
 * this method is called.
 */
export async function rotate(this: ADB): Promise<void> {
  await this.adbExecEmu(['rotate']);
}

/**
 * Emulate power state change on the connected emulator.
 *
 * @param state - Either 'on' or 'off'.
 */
export async function powerAC(this: ADB, state: PowerAcStates = 'on'): Promise<void> {
  if (!(Object.values(this.POWER_AC_STATES) as string[]).includes(state)) {
    throw new TypeError(
      `Wrong power AC state sent '${state}'. Supported values: ${Object.values(this.POWER_AC_STATES).join(', ')}]`,
    );
  }
  await this.adbExecEmu(['power', 'ac', state]);
}

/**
 * Emulate sensors values on the connected emulator.
 *
 * @param sensor - Sensor type declared in SENSORS items.
 * @param value  - Number to set as the sensor value.
 * @throws - If sensor type or sensor value is not defined
 */
export async function sensorSet(this: ADB, sensor: string, value: Sensors): Promise<void> {
  if (!(Object.values(this.SENSORS) as string[]).includes(sensor)) {
    throw new TypeError(
      `Unsupported sensor sent '${sensor}'. Supported values: ${Object.values(this.SENSORS).join(', ')}]`,
    );
  }
  if (value == null) {
    throw new TypeError(
      `Missing/invalid sensor value argument. ` +
        `You need to provide a valid value to set to the sensor in ` +
        `format <value-a>[:<value-b>[:<value-c>[...]]].`,
    );
  }
  await this.adbExecEmu(['sensor', 'set', sensor, `${value}`]);
}

/**
 * Read the current value of a sensor on the connected emulator
 * through the emulator console.
 *
 * The console is used rather than `adb emu` because some adb versions
 * do not print the console reply of `adb emu` commands.
 *
 * @param sensor - Sensor type declared in SENSORS items.
 * @returns The sensor value components, for example `[x, y, z]`
 * for the accelerometer in m/s^2.
 * @throws If the sensor type is not supported or the console reply cannot be parsed.
 */
export async function sensorGet(this: ADB, sensor: Sensors): Promise<number[]> {
  if (!(Object.values(this.SENSORS) as string[]).includes(sensor)) {
    throw new TypeError(
      `Unsupported sensor sent '${sensor}'. Supported values: ${Object.values(this.SENSORS).join(', ')}`,
    );
  }
  const output = await execSensorConsoleCommand(this, ['sensor', 'get', sensor]);
  // e.g. 'acceleration = 0:9.77631:0.812349'
  const match = new RegExp(`^${sensor}\\s*=\\s*(\\S+)`, 'm').exec(output);
  const values = match ? match[1].split(':').map(Number) : [];
  if (values.length === 0 || values.some((v) => !Number.isFinite(v))) {
    throw new Error(`Cannot parse the '${sensor}' sensor value from the emulator console output: '${output}'`);
  }
  return values;
}

/**
 * Shake the connected emulator.
 *
 * The accelerometer reading at rest is read first. Then the axis in the
 * screen plane that carries the least gravity (x in portrait, y in landscape)
 * swings by `amplitude` m/s^2 to alternating sides for `durationMs`
 * milliseconds. Each swing is held for `phaseMs` milliseconds after the
 * emulator applied it. Finally the reading at rest is restored, also if the
 * shake fails midway.
 * Shakes of the same device run one after another, so that none of them
 * takes another's swing for the reading at rest.
 *
 * With the defaults the device reports about 3.5 g for about 3 s, swinging
 * twenty times at about the pace of a hand shaking a phone. Common shake
 * detectors recognise that: Square's Seismic, g-force thresholds of up to
 * 3.5 g, and React Native's ShakeDetector, which waits for 8 changes of
 * direction, or 16 in the bridgeless dev support manager that new React
 * Native apps use. It samples only every 67 ms or so, so twenty swings leave
 * it room to miss one or two. The linear acceleration sensor, which Android
 * derives from the accelerometer, swings along.
 * Emulators pass accelerometer values through unclamped. 3.5 g stays inside
 * the 39.3 m/s^2 range that images of API level 29 and later report (older
 * images report 2.8, less than gravity).
 * On API level 30 the default is sixteen 900 ms swings (see below).
 *
 * @param opts - Shake options
 * @throws If the accelerometer cannot be read or written through the emulator console,
 * or its reading is not one of a device at rest (x or y well above gravity).
 */
export async function shake(this: ADB, opts: ShakeOptions = {}): Promise<void> {
  // Android 11 emulator images never send 'set-delay' to the emulator, so the emulator
  // pushes sensor values to them only every 800 ms (its default). Each swing must last
  // longer than that to be seen, and React Native may need sixteen of them, so there the
  // shake takes about 14 s.
  const isSlowSensorPush =
    (opts.durationMs === undefined || opts.phaseMs === undefined) && (await this.getApiLevel()) === 30;
  const {amplitude = 33, phaseMs = isSlowSensorPush ? 900 : 150} = opts;
  if (!(Number.isFinite(amplitude) && amplitude > 0)) {
    throw new TypeError(`The shake amplitude must be a positive number of m/s^2. '${amplitude}' was given`);
  }
  if (!(Number.isInteger(phaseMs) && phaseMs > 0)) {
    throw new TypeError(`The shake phase duration must be a positive integer of ms. '${phaseMs}' was given`);
  }
  // The default is a number of swings, whatever their length
  const {durationMs = (isSlowSensorPush ? 16 : 20) * phaseMs} = opts;
  if (!(Number.isInteger(durationMs) && durationMs > 0)) {
    throw new TypeError(`The shake duration must be a positive integer of ms. '${durationMs}' was given`);
  }
  const halfCycles = Math.max(1, Math.round(durationMs / phaseMs));
  await SHAKE_GUARD.acquire(this.curDeviceId ?? '', async () => {
    const sensor = this.SENSORS.ACCELERATION;
    const atRest = await this.sensorGet(sensor);
    if (atRest.length !== 3) {
      throw new Error(`The emulator accelerometer returned an unexpected value: ${atRest.join(':')}`);
    }
    // At rest the screen-plane axes carry gravity at most. More than that is most likely
    // a swing that an earlier shake could not restore, and shaking around it would keep it.
    if (Math.abs(atRest[0]) > MAX_SCREEN_AXIS_AT_REST || Math.abs(atRest[1]) > MAX_SCREEN_AXIS_AT_REST) {
      throw new Error(
        `The emulator accelerometer reads ${atRest.join(':')}, which is not a device at rest. ` +
          `Set it back to the reading it had before in the emulator console first ` +
          `(for example 'sensor set acceleration 0:9.81:0' in portrait)`,
      );
    }
    const axis = Math.abs(atRest[0]) <= Math.abs(atRest[1]) ? 0 : 1;
    const setAcceleration = async (values: number[]) =>
      await execSensorConsoleCommand(this, ['sensor', 'set', sensor, values.join(':')]);
    const restore = async () => {
      try {
        await setAcceleration(atRest);
      } catch (e) {
        throw new Error(
          `Could not restore the emulator accelerometer to ${atRest.join(':')}: ${(e as Error).message}`,
          {
            cause: e,
          },
        );
      }
    };
    log.debug(`Shaking the emulator around the accelerometer value at rest ${atRest.join(':')}`);
    try {
      for (let i = 0; i < halfCycles; i++) {
        const swing = [...atRest];
        swing[axis] += i % 2 === 0 ? amplitude : -amplitude;
        await setAcceleration(swing);
        await sleep(phaseMs);
      }
    } catch (e) {
      // The swing error is the cause; a failed restore after it is only logged
      try {
        await restore();
      } catch (restoreError) {
        log.warn((restoreError as Error).message);
      }
      throw e;
    }
    // Not best effort: if the reading at rest cannot be restored, the caller must know
    await restore();
  });
}

/**
 * Emulate power capacity change on the connected emulator.
 *
 * @param percent - Percentage value in range [0, 100].
 */
export async function powerCapacity(this: ADB, percent: string | number = 100): Promise<void> {
  const percentInt = parseInt(`${percent}`, 10);
  if (isNaN(percentInt) || percentInt < 0 || percentInt > 100) {
    throw new TypeError(`The percentage value should be valid integer between 0 and 100`);
  }
  await this.adbExecEmu(['power', 'capacity', `${percentInt}`]);
}

/**
 * Emulate power off event on the connected emulator.
 */
export async function powerOFF(this: ADB): Promise<void> {
  await this.powerAC(this.POWER_AC_STATES.POWER_AC_OFF);
  await this.powerCapacity(0);
}

/**
 * Emulate send SMS event on the connected emulator.
 *
 * @param phoneNumber - The phone number of message sender.
 * @param message - The message content.
 * @throws If phone number has invalid format.
 */
export async function sendSMS(this: ADB, phoneNumber: string | number, message = ''): Promise<void> {
  if (!message) {
    throw new TypeError('SMS message must not be empty');
  }
  if (!Number.isInteger(phoneNumber) && util.isEmpty(phoneNumber)) {
    throw new TypeError('Phone number most not be empty');
  }
  await this.adbExecEmu(['sms', 'send', `${phoneNumber}`, message]);
}

/**
 * Emulate GSM call event on the connected emulator.
 *
 * @param phoneNumber - The phone number of the caller.
 * @param action - One of available GSM call actions.
 * @throws If phone number has invalid format.
 * @throws If _action_ value is invalid.
 */
export async function gsmCall(this: ADB, phoneNumber: string | number, action: GsmCallActions): Promise<void> {
  if (!Object.values(this.GSM_CALL_ACTIONS).includes(action)) {
    throw new TypeError(
      `Invalid gsm action param ${action}. Supported values: ${Object.values(this.GSM_CALL_ACTIONS).join(', ')}`,
    );
  }
  if (!Number.isInteger(phoneNumber) && util.isEmpty(phoneNumber)) {
    throw new TypeError('Phone number most not be empty');
  }
  await this.adbExecEmu(['gsm', action, `${phoneNumber}`]);
}

/**
 * Emulate GSM signal strength change event on the connected emulator.
 *
 * @param strength - A number in range [0, 4];
 * @throws If _strength_ value is invalid.
 */
export async function gsmSignal(this: ADB, strength: GsmSignalStrength = 4): Promise<void> {
  const strengthInt = parseInt(`${strength}`, 10);
  if (!(this.GSM_SIGNAL_STRENGTHS as readonly number[]).includes(strengthInt)) {
    throw new TypeError(
      `Invalid signal strength param ${strength}. Supported values: ${Object.values(this.GSM_SIGNAL_STRENGTHS).join(', ')}`,
    );
  }
  log.info('gsm signal-profile <strength> changes the reported strength on next (15s) update.');
  await this.adbExecEmu(['gsm', 'signal-profile', `${strength}`]);
}

/**
 * Emulate GSM voice event on the connected emulator.
 *
 * @param state - Either 'on' or 'off'.
 * @throws If _state_ value is invalid.
 */
export async function gsmVoice(this: ADB, state: GsmVoiceStates = 'on'): Promise<void> {
  // gsm voice <state> allows you to change the state of your GPRS connection
  if (!Object.values(this.GSM_VOICE_STATES).includes(state)) {
    throw new TypeError(
      `Invalid gsm voice state param ${state}. Supported values: ${Object.values(this.GSM_VOICE_STATES).join(', ')}`,
    );
  }
  await this.adbExecEmu(['gsm', 'voice', state]);
}

/**
 * Emulate network speed change event on the connected emulator.
 *
 * @param speed
 *  One of possible NETWORK_SPEED values.
 * @throws If _speed_ value is invalid.
 */
export async function networkSpeed(this: ADB, speed: NetworkSpeed = 'full'): Promise<void> {
  // network speed <speed> allows you to set the network speed emulation.
  if (!Object.values(this.NETWORK_SPEED).includes(speed)) {
    throw new Error(
      `Invalid network speed param ${speed}. Supported values: ${Object.values(this.NETWORK_SPEED).join(', ')}`,
    );
  }
  await this.adbExecEmu(['network', 'speed', speed]);
}

/**
 * Executes a command through emulator telnet console interface and returns its output
 *
 * @param cmd - The actual command to execute. See
 * https://developer.android.com/studio/run/emulator-console for more details
 * on available commands
 * @param opts
 * @returns The command output
 * @throws If there was an error while connecting to the Telnet console
 * or if the given command returned non-OK response
 */
export async function execEmuConsoleCommand(
  this: ADB,
  cmd: string[] | string,
  opts: ExecTelnetOptions = {},
): Promise<string> {
  let port = parseInt(`${opts.port}`, 10);
  if (!port) {
    const portMatch = /emulator-(\d+)/i.exec(this.curDeviceId as string);
    if (!portMatch) {
      throw new Error(
        `Cannot parse the console port number from the device identifier '${this.curDeviceId}'. ` +
          `Is it an emulator?`,
      );
    }
    port = parseInt(portMatch[1], 10);
  }
  const host = '127.0.0.1';
  const {execTimeout = 60000, connTimeout = 5000, initTimeout = 5000} = opts;
  await this.resetTelnetAuthToken();

  const okFlag = /^OK$/m;
  const nokFlag = /^KO\b/m;
  const eol = '\r\n';
  const client = net.connect({
    host,
    port,
  });

  return await new Promise<string>((resolve, reject) => {
    const connTimeoutObj = setTimeout(
      () => reject(new Error(`Cannot connect to the Emulator console at ${host}:${port} after ${connTimeout}ms`)),
      connTimeout,
    );
    let execTimeoutObj: NodeJS.Timeout;
    let initTimeoutObj: NodeJS.Timeout;
    let isCommandSent = false;
    let serverResponse: Buffer[] = [];

    client.once('error', (e) => {
      clearTimeout(connTimeoutObj);
      reject(new Error(`Cannot connect to the Emulator console at ${host}:${port}. Original error: ${e.message}`));
    });

    client.once('connect', () => {
      clearTimeout(connTimeoutObj);
      initTimeoutObj = setTimeout(
        () =>
          reject(
            new Error(
              `Did not get the initial response from the Emulator console at ${host}:${port} ` +
                `after ${initTimeout}ms`,
            ),
          ),
        initTimeout,
      );
    });

    client.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      serverResponse.push(buf);
      const output = Buffer.concat(serverResponse).toString('utf8').trim();
      if (okFlag.test(output)) {
        // The initial incoming data chunk confirms the interface is ready for input
        if (!isCommandSent) {
          clearTimeout(initTimeoutObj);
          serverResponse = [];
          const cmdStr = Array.isArray(cmd) ? util.quote(cmd) : `${cmd}`;
          log.debug(`Executing Emulator console command: ${cmdStr}`);
          client.write(cmdStr);
          client.write(eol);
          isCommandSent = true;
          execTimeoutObj = setTimeout(
            () =>
              reject(
                new Error(
                  `Did not get any response from the Emulator console at ${host}:${port} ` +
                    `to '${String(cmd)}' command after ${execTimeout}ms`,
                ),
              ),
            execTimeout,
          );
          return;
        }
        clearTimeout(execTimeoutObj);
        client.end();
        const outputArr = output.split(eol);
        // remove the redundant OK flag from the resulting command output
        return resolve(
          outputArr
            .slice(0, outputArr.length - 1)
            .join('\n')
            .trim(),
        );
      } else if (nokFlag.test(output)) {
        clearTimeout(initTimeoutObj);
        clearTimeout(execTimeoutObj);
        client.end();
        const outputArr = output.split(eol);
        return reject((outputArr.at(-1) || '').trim());
      }
    });
  });
}

/**
 * Retrieves emulator version from the file system
 *
 * @returns If no version info could be parsed then an empty
 * object is returned
 */
export async function getEmuVersionInfo(this: ADB): Promise<EmuVersionInfo> {
  const propsPath = path.join(this.sdkRoot as string, 'emulator', 'source.properties');
  if (!(await fs.exists(propsPath))) {
    return {};
  }

  const content = await fs.readFile(propsPath, 'utf8');
  const revisionMatch = /^Pkg\.Revision=([\d.]+)$/m.exec(content);
  const result: EmuVersionInfo = {};
  if (revisionMatch) {
    result.revision = revisionMatch[1];
  }
  const buildIdMatch = /^Pkg\.BuildId=(\d+)$/m.exec(content);
  if (buildIdMatch) {
    result.buildId = parseInt(buildIdMatch[1], 10);
  }
  return result;
}

/**
 * Retrieves emulator image properties from the local file system
 *
 * @param avdName Emulator name. Should NOT start with '@' character
 * @throws if there was a failure while extracting the properties
 * @returns The content of emulator image properties file.
 * Usually this configuration .ini file has the following content:
 *   avd.ini.encoding=UTF-8
 *   path=/Users/username/.android/avd/Pixel_XL_API_30.avd
 *   path.rel=avd/Pixel_XL_API_30.avd
 *   target=android-30
 */
export async function getEmuImageProperties(this: ADB, avdName: string): Promise<StringRecord> {
  const avds = await listEmulators();
  const avd = avds.find(({name}) => name === avdName);
  if (!avd) {
    let msg = `Cannot find '${avdName}' emulator. `;
    if (avds.length === 0) {
      msg += `No emulators have been detected on your system`;
    } else {
      msg += `Available avd names are: ${avds.map(({name}) => name).join(', ')}`;
    }
    throw new Error(msg);
  }
  return ini.parse(await fs.readFile(avd.config, 'utf8'));
}

/**
 * Check if given emulator exists in the list of available avds.
 *
 * @param avdName - The name of emulator to verify for existence.
 * Should NOT start with '@' character
 * @throws If the emulator with given name does not exist.
 */
export async function checkAvdExist(this: ADB, avdName: string): Promise<boolean> {
  const avds = await listEmulators();
  if (!avds.some(({name}) => name === avdName)) {
    let msg = `Avd '${avdName}' is not available. `;
    if (avds.length === 0) {
      msg += `No emulators have been detected on your system`;
    } else {
      msg += `Please select your avd name from one of these: '${avds.map(({name}) => name).join(', ')}'`;
    }
    throw new Error(msg);
  }
  return true;
}

/**
 * Send an arbitrary Telnet command to the device under test.
 *
 * @param command - The command to be sent.
 * @returns The actual output of the given command.
 */
export async function sendTelnetCommand(this: ADB, command: string): Promise<string> {
  return await this.execEmuConsoleCommand(command, {port: await this.getEmulatorPort()});
}

// #region Private functions

/**
 * Retrieves the list of available Android emulators
 *
 * @returns
 */
async function listEmulators(): Promise<EmuInfo[]> {
  let avdsRoot = process.env.ANDROID_AVD_HOME;
  if (await dirExists(avdsRoot ?? '')) {
    return await getAvdConfigPaths(avdsRoot as string);
  }

  if (avdsRoot) {
    log.warn(`The value of the ANDROID_AVD_HOME environment variable '${avdsRoot}' is not an existing directory`);
  }

  const prefsRoot = await getAndroidPrefsRoot();
  if (!prefsRoot) {
    return [];
  }

  avdsRoot = path.resolve(prefsRoot, 'avd');
  if (!(await dirExists(avdsRoot))) {
    log.debug(`Virtual devices config root '${avdsRoot}' is not an existing directory`);
    return [];
  }

  return await getAvdConfigPaths(avdsRoot);
}

/**
 * Get configuration paths of all virtual devices
 *
 * @param avdsRoot Path to the directory that contains the AVD .ini files
 * @returns
 */
async function getAvdConfigPaths(avdsRoot: string): Promise<EmuInfo[]> {
  const configs = await fs.glob('*.ini', {
    cwd: avdsRoot,
    absolute: true,
  });
  return configs
    .map((confPath) => {
      const avdName = path.basename(confPath).split('.').slice(0, -1).join('.');
      return {name: avdName, config: confPath};
    })
    .filter(({name}) => name?.trim());
}

/**
 * Retrieves the full path to the Android preferences root
 *
 * @returns The full path to the folder or `null` if the folder cannot be found
 */
async function getAndroidPrefsRoot(): Promise<string | null> {
  let location = process.env.ANDROID_EMULATOR_HOME;
  if (await dirExists(location ?? '')) {
    return location ?? null;
  }

  if (location) {
    log.warn(`The value of the ANDROID_EMULATOR_HOME environment variable '${location}' is not an existing directory`);
  }

  const home = process.env.HOME || process.env.USERPROFILE;
  if (home) {
    location = path.resolve(home, '.android');
  }

  if (!(await dirExists(location ?? ''))) {
    log.debug(`Android config root '${location}' is not an existing directory`);
    return null;
  }

  return location ?? null;
}

/**
 * Check if a path exists on the filesystem and is a directory
 *
 * @param location The full path to the directory
 * @returns
 */
async function dirExists(location: string): Promise<boolean> {
  return (await fs.exists(location)) && (await fs.stat(location)).isDirectory();
}

/**
 * Runs an emulator console command for the sensor helpers.
 * `execEmuConsoleCommand` rejects console `KO` replies with a plain string,
 * for example when the sensor is disabled on the AVD. This turns them into errors.
 */
async function execSensorConsoleCommand(adb: ADB, cmd: string[]): Promise<string> {
  try {
    return await adb.execEmuConsoleCommand(cmd);
  } catch (e) {
    throw e instanceof Error ? e : new Error(`The emulator console rejected '${cmd.join(' ')}': ${String(e)}`);
  }
}

// #endregion
