import path from 'node:path';

import {fs, net, system, tempDir, timing, util} from '@appium/support';
import type {NetOptions, HttpUploadOptions} from '@appium/support';
import type {ADB} from 'appium-adb';
import {waitForCondition} from 'asyncbox';
import {exec, type SubProcess} from 'teen_process';

import type {AndroidDriverConstraints} from '../constraints.js';
import type {AndroidDriver} from '../driver.js';
import type {StartScreenRecordingOpts, StopScreenRecordingOpts, ScreenRecordingProperties} from './types.js';

declare module '../driver.js' {
  interface AndroidDriver<C extends AndroidDriverConstraints> {
    startRecordingScreen(...args: Parameters<typeof startRecordingScreen>): ReturnType<typeof startRecordingScreen>;
    stopRecordingScreen(...args: Parameters<typeof stopRecordingScreen>): ReturnType<typeof stopRecordingScreen>;
  }
}

const RETRY_PAUSE = 300;
const RETRY_TIMEOUT = 5000;
const MAX_RECORDING_TIME_SEC = 60 * 3;
const MAX_TIME_SEC = 60 * 30;
const DEFAULT_RECORDING_TIME_SEC = MAX_RECORDING_TIME_SEC;
const PROCESS_SHUTDOWN_TIMEOUT = 10 * 1000;
const SCREENRECORD_BINARY = 'screenrecord';
const DEFAULT_EXT = '.mp4';
const MIN_EMULATOR_API_LEVEL = 27;
const FFMPEG_BINARY = `ffmpeg${system.isWindows() ? '.exe' : ''}`;
const ADB_PULL_TIMEOUT = 5 * 60 * 1000;

/**
 * Starts screen recording on the Android device.
 *
 * This method uses Android's `screenrecord` command to capture the screen.
 * The recording can be configured with various options such as video size,
 * bit rate, time limit, and more. A previous recording that `stopRecordingScreen`
 * could not deliver is discarded.
 *
 * @param options Recording options. See {@link StartScreenRecordingOpts} for details.
 * @returns Promise that resolves to the result of stopping any previous recording,
 * or an empty string if there was no previous recording, or it was uploaded or discarded.
 * @throws {Error} If screen recording is not supported on the device or emulator,
 * if the time limit is invalid, or if the active recording cannot be delivered.
 */
export async function startRecordingScreen(
  this: AndroidDriver,
  options: StartScreenRecordingOpts = {},
): Promise<string> {
  await verifyScreenRecordIsSupported(this.adb, this.isEmulator());

  let previousRecording = '';
  if (!options.forceRestart) {
    if (this._screenRecordingProperties?.isUndelivered) {
      this.log.warn('The previous screen recording could not be delivered and is going to be discarded.');
    } else {
      previousRecording = await this.stopRecordingScreen(options);
    }
  }
  try {
    await startNewRecording.call(this, options);
  } catch (err) {
    if (previousRecording) {
      this.log.warn('The previous screen recording was discarded because the new recording failed to start.');
    }
    throw err;
  }
  return previousRecording;
}

async function startNewRecording(this: AndroidDriver, options: StartScreenRecordingOpts): Promise<void> {
  const {videoSize, timeLimit = DEFAULT_RECORDING_TIME_SEC, bugReport, bitRate} = options;

  if (await terminateBackgroundScreenRecording(this.adb, true)) {
    this.log.warn(
      `There were some ${SCREENRECORD_BINARY} process leftovers running ` +
        `in the background. Make sure you stop screen recording each time after it is started, ` +
        `otherwise the recorded media might quickly exceed all the free space on the device under test.`,
    );
  }

  await discardScreenRecording.bind(this)();

  const timeout = parseFloat(String(timeLimit));
  if (isNaN(timeout) || timeout > MAX_TIME_SEC || timeout <= 0) {
    throw new Error(
      `The timeLimit value must be in range [1, ${MAX_TIME_SEC}] seconds. ` +
        `The value of '${timeLimit}' has been passed instead.`,
    );
  }

  const recordingProps: ScreenRecordingProperties = {
    timer: new timing.Timer().start(),
    videoSize,
    timeLimit,
    currentTimeLimit: timeLimit,
    bitRate,
    bugReport,
    records: [],
    recordingProcess: null,
    stopped: false,
  };
  this._screenRecordingProperties = recordingProps;
  try {
    await scheduleScreenRecord.bind(this)(recordingProps);
  } catch (err) {
    // Otherwise each following start or stop call would fail because there are no records to fetch
    this._screenRecordingProperties = undefined;
    throw err;
  }
}

/**
 * Stops screen recording and returns the recorded video.
 *
 * This method stops any active screen recording session and returns the recorded
 * video as a base64-encoded string or uploads it to a remote location if specified.
 * If multiple recording chunks were created (for long recordings), they will be
 * merged using ffmpeg if available. If pulling or delivery fails, call this method
 * again to retrieve the remaining chunks, optionally with different upload options.
 * They are kept until a new recording starts or the session ends.
 *
 * @param options Stop recording options. See {@link StopScreenRecordingOpts} for details.
 * @returns Promise that resolves to the recorded video as a base64-encoded string
 * if `remotePath` is not provided, or an empty string after an upload or if there is no recording.
 * @throws {Error} If screen recording is not supported, the process cannot be stopped,
 * or the video cannot be retrieved or delivered.
 */
export async function stopRecordingScreen(this: AndroidDriver, options: StopScreenRecordingOpts = {}): Promise<string> {
  await verifyScreenRecordIsSupported(this.adb, this.isEmulator());

  const props = this._screenRecordingProperties;
  if (props) {
    props.stopped = true;
  }

  try {
    await terminateBackgroundScreenRecording(this.adb, false);
  } catch (err) {
    this.log.warn((err as Error).message);
    if (props) {
      this.log.warn('The resulting video might be corrupted');
    }
  }

  if (!props) {
    this.log.info(`Screen recording has not been previously started by Appium. There is nothing to stop`);
    return '';
  }

  if (props?.recordingProcess?.isRunning) {
    try {
      await props.recordingProcess.stop('SIGINT', PROCESS_SHUTDOWN_TIMEOUT);
    } catch {
      throw this.log.errorWithException(`Unable to stop screen recording within ${PROCESS_SHUTDOWN_TIMEOUT}ms`);
    }
    props.recordingProcess = null;
  }

  if (util.isEmpty(props.records)) {
    throw this.log.errorWithException(
      `No screen recordings have been stored on the device so far. ` +
        `Are you sure the ${SCREENRECORD_BINARY} utility works as expected?`,
    );
  }

  let result: string;
  try {
    result = await deliverRecording.bind(this)(props.records, options);
  } catch (err) {
    await keepUndeliveredRecording.bind(this)(props);
    throw err;
  }
  await discardScreenRecording.bind(this)();
  return result;
}

/**
 * Stops the current recording and deletes its files from the device. Failures are only logged.
 */
export async function discardScreenRecording(this: AndroidDriver): Promise<void> {
  const props = this._screenRecordingProperties;
  this._screenRecordingProperties = undefined;
  if (!props) {
    return;
  }
  // This also prevents the next chunk from being scheduled
  props.stopped = true;
  if (props.recordingProcess?.isRunning) {
    await stopRecordingProcess.bind(this)(props.recordingProcess, true);
  }
  const {records} = props;
  if (records.length === 0) {
    return;
  }
  try {
    await this.adb.shell(['rm', '-f', ...records]);
  } catch (err) {
    this.log.warn(`Cannot delete the screen recording from the device: ${(err as Error).message}`);
  }
}

// #region Internal helpers

async function deliverRecording(
  this: AndroidDriver,
  records: string[],
  options: StopScreenRecordingOpts,
): Promise<string> {
  const tmpRoot = await tempDir.openDir();
  try {
    const localRecords: string[] = [];
    for (const pathOnDevice of records) {
      const relativePath = path.resolve(tmpRoot, path.posix.basename(pathOnDevice));
      localRecords.push(relativePath);
      await this.adb.pull(pathOnDevice, relativePath, {timeout: ADB_PULL_TIMEOUT});
    }
    let resultFilePath = localRecords.at(-1) as string;
    if (localRecords.length > 1) {
      this.log.info(`Got ${localRecords.length} screen recordings. Trying to merge them`);
      try {
        resultFilePath = await mergeScreenRecords.bind(this)(localRecords);
      } catch (e) {
        this.log.warn(
          `Cannot merge the recorded files. The most recent screen recording is going to be returned as the result. ` +
            `Original error: ${(e as Error).message}`,
        );
      }
    }
    if (util.isEmpty(options.remotePath)) {
      const {size} = await fs.stat(resultFilePath);
      this.log.debug(`The size of the resulting screen recording is ${util.toReadableSizeString(size)}`);
    }
    return await uploadRecordedMedia(resultFilePath, options.remotePath, options);
  } finally {
    try {
      await fs.rimraf(tmpRoot);
    } catch (err) {
      this.log.warn(`Cannot delete the temporary folder '${tmpRoot}': ${(err as Error).message}`);
    }
  }
}

async function keepUndeliveredRecording(this: AndroidDriver, props: ScreenRecordingProperties): Promise<void> {
  const {records} = props;
  const missing = await listMissingFiles.bind(this)(records);
  if (missing.length) {
    this.log.warn(`These screen recording chunks are missing on the device: ${missing.join(', ')}`);
    // A chunk that is still starting adds itself to the same array
    records.splice(0, records.length, ...records.filter((record) => !missing.includes(record)));
  }
  if (records.length === 0) {
    this._screenRecordingProperties = undefined;
    return;
  }
  props.isUndelivered = true;
  this.log.warn(
    'The screen recording was kept on the device. Stop the screen recording again to retrieve it ' +
      'before a new recording is started or the session ends.',
  );
}

async function listMissingFiles(this: AndroidDriver, paths: string[]): Promise<string[]> {
  try {
    const output = await this.adb.shell([
      'sh',
      '-c',
      'for f in "$@"; do [ -e "$f" ] || echo "$f"; done',
      'sh',
      ...paths,
    ]);
    return output
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch (err) {
    // The device may be offline, which does not mean that the files are gone
    this.log.warn(`Cannot check which screen recording chunks are still on the device: ${(err as Error).message}`);
    return [];
  }
}

async function uploadRecordedMedia(
  localFile: string,
  remotePath?: string,
  uploadOptions: StopScreenRecordingOpts = {},
): Promise<string> {
  if (util.isEmpty(remotePath)) {
    return (await util.toInMemoryBase64(localFile)).toString();
  }

  const {user, pass, method, headers, fileFieldName, formFields} = uploadOptions;
  const options: NetOptions & HttpUploadOptions = {
    method: method || 'PUT',
    headers,
    fileFieldName,
    formFields,
  };
  if (user && pass) {
    options.auth = {user, pass};
  }
  await net.uploadFile(localFile, remotePath as string, options);
  return '';
}

async function verifyScreenRecordIsSupported(adb: ADB, isEmulator: boolean): Promise<void> {
  const apiLevel = await adb.getApiLevel();
  if (isEmulator && apiLevel < MIN_EMULATOR_API_LEVEL) {
    throw new Error(
      `Screen recording does not work on emulators running Android API level less than ${MIN_EMULATOR_API_LEVEL}`,
    );
  }
}

async function scheduleScreenRecord(
  this: AndroidDriver,
  recordingProperties: ScreenRecordingProperties,
): Promise<void> {
  if (recordingProperties.stopped) {
    return;
  }

  const {videoSize, bitRate, bugReport, currentTimeLimit, records} = recordingProperties;
  const pathOnDevice = `/sdcard/${util.uuidV4().substring(0, 8)}${DEFAULT_EXT}`;
  const recordingProc = this.adb.screenrecord(pathOnDevice, {
    videoSize,
    bitRate,
    timeLimit: resolveChunkTimeLimit(currentTimeLimit),
    bugReport,
  });

  // If the process ends before its file is found then it might have failed to start,
  // and the next chunk would fail the same way
  let isFileCreated = false;
  let hasEndedEarly = false;
  let hasFailed = false;
  recordingProc.on('end', () => {
    if (isFileCreated) {
      scheduleNextChunk.bind(this)(recordingProperties);
    } else {
      hasEndedEarly = true;
    }
  });
  // This event is only emitted if the exit code is not zero
  recordingProc.on('die', () => {
    hasFailed = true;
  });

  recordingProperties.recordingProcess = recordingProc;
  try {
    await recordingProc.start(0);
    await waitForRecordFile(this.adb, pathOnDevice, () => hasFailed);
  } catch (err) {
    // This also prevents the next chunk from being scheduled
    recordingProperties.stopped = true;
    // Only the first chunk is known to have no other recordings running on the device
    const shouldTerminateAll = util.isEmpty(records);
    await cleanUpFailedChunk.bind(this)(recordingProc, pathOnDevice, shouldTerminateAll);
    throw err;
  }

  records.push(pathOnDevice);
  isFileCreated = true;
  if (hasEndedEarly) {
    scheduleNextChunk.bind(this)(recordingProperties);
  }
}

function scheduleNextChunk(this: AndroidDriver, recordingProperties: ScreenRecordingProperties): void {
  const {timer, timeLimit, stopped} = recordingProperties;
  if (stopped || !util.hasValue(timeLimit)) {
    return;
  }
  const currentDuration = timer.getDuration().asSeconds.toFixed(0);
  this.log.debug(`The overall screen recording duration is ${currentDuration}s so far`);
  const timeLimitInt = parseInt(String(timeLimit), 10);
  if (isNaN(timeLimitInt) || Number(currentDuration) >= timeLimitInt) {
    this.log.debug('There is no need to start the next recording chunk');
    return;
  }

  recordingProperties.currentTimeLimit = timeLimitInt - Number(currentDuration);
  this.log.debug(
    `Starting the next ${resolveChunkTimeLimit(recordingProperties.currentTimeLimit)}s-chunk ` +
      `of screen recording in order to achieve ${timeLimitInt}s total duration`,
  );
  void (async () => {
    try {
      await scheduleScreenRecord.bind(this)(recordingProperties);
    } catch (e) {
      this.log.error((e as Error).stack);
      recordingProperties.stopped = true;
    }
  })();
}

function resolveChunkTimeLimit(timeLimit?: string | number | null): number {
  const timeLimitInt = parseInt(String(timeLimit), 10);
  return isNaN(timeLimitInt) ? MAX_RECORDING_TIME_SEC : Math.min(timeLimitInt, MAX_RECORDING_TIME_SEC);
}

async function waitForRecordFile(adb: ADB, pathOnDevice: string, hasProcessFailed: () => boolean): Promise<void> {
  try {
    await waitForCondition(async () => hasProcessFailed() || (await adb.fileExists(pathOnDevice)), {
      waitMs: RETRY_TIMEOUT,
      intervalMs: RETRY_PAUSE,
    });
  } catch {
    throw new Error(
      `The expected screen record file '${pathOnDevice}' does not exist after ${RETRY_TIMEOUT}ms. ` +
        `Is ${SCREENRECORD_BINARY} utility available and operational on the device under test?`,
    );
  }
  // The file is created before the video encoder is configured, so it may exist even if the start has failed
  if (hasProcessFailed()) {
    throw new Error(
      `The ${SCREENRECORD_BINARY} process has unexpectedly ended during the start. ` +
        `Does the device under test support the provided recording options?`,
    );
  }
}

async function cleanUpFailedChunk(
  this: AndroidDriver,
  recordingProcess: SubProcess,
  pathOnDevice: string,
  shouldTerminateAll: boolean,
): Promise<void> {
  // Each step must be done even if the previous ones fail
  await stopRecordingProcess.bind(this)(recordingProcess, shouldTerminateAll);
  try {
    await this.adb.rimraf(pathOnDevice);
  } catch (err) {
    this.log.warn(`Unable to delete the failed screen recording '${pathOnDevice}': ${(err as Error).message}`);
  }
}

async function stopRecordingProcess(
  this: AndroidDriver,
  recordingProcess: SubProcess,
  shouldTerminateAll: boolean,
): Promise<void> {
  if (shouldTerminateAll) {
    try {
      await terminateBackgroundScreenRecording(this.adb, true);
    } catch (err) {
      this.log.warn((err as Error).message);
    }
  }
  try {
    if (recordingProcess.isRunning) {
      await recordingProcess.stop('SIGINT', PROCESS_SHUTDOWN_TIMEOUT);
    }
  } catch (err) {
    this.log.warn(`Unable to stop the screen recording process: ${(err as Error).message}`);
  }
}

async function mergeScreenRecords(this: AndroidDriver, mediaFiles: string[]): Promise<string> {
  try {
    await fs.which(FFMPEG_BINARY);
  } catch {
    throw new Error(
      `${FFMPEG_BINARY} utility is not available in PATH. Please install it from https://www.ffmpeg.org/`,
    );
  }
  const configContent = mediaFiles.map((x) => `file '${x}'`).join('\n');
  const configFile = path.resolve(path.dirname(mediaFiles[0]), 'config.txt');
  await fs.writeFile(configFile, configContent, 'utf8');
  this.log.debug(`Generated ffmpeg merging config '${configFile}' with items:\n${configContent}`);
  const result = path.resolve(path.dirname(mediaFiles[0]), `merge_${Math.floor(+new Date())}${DEFAULT_EXT}`);
  const args = ['-safe', '0', '-f', 'concat', '-i', configFile, '-c', 'copy', result];
  this.log.info(`Initiating screen records merging using the command '${FFMPEG_BINARY} ${args.join(' ')}'`);
  await exec(FFMPEG_BINARY, args);
  return result;
}

async function terminateBackgroundScreenRecording(adb: ADB, force = true): Promise<boolean> {
  const screenrecordPids = await adb.getProcessIdsByName(SCREENRECORD_BINARY);
  if (util.isEmpty(screenrecordPids)) {
    return false;
  }

  try {
    await adb.shell(['kill', force ? '-15' : '-2', ...screenrecordPids.map(String)]);
    await waitForCondition(async () => util.isEmpty(await adb.getProcessIdsByName(SCREENRECORD_BINARY)), {
      waitMs: PROCESS_SHUTDOWN_TIMEOUT,
      intervalMs: 500,
    });
    return true;
  } catch (err) {
    throw new Error(`Unable to stop the background screen recording: ${(err as Error).message}`, {
      cause: err,
    });
  }
}

// #endregion
