import {EventEmitter} from 'node:events';

import {logger, util} from '@appium/support';
import {LRUCache} from 'lru-cache';
import {SubProcess, exec} from 'teen_process';
import type {ExecError} from 'teen_process';

import type {ADBExecutable, LogEntry, LogcatOpts as StartCaptureOptions} from './tools/types.js';

const log = logger.getLogger('Logcat');
const MAX_BUFFER_SIZE = 10000;
const LOGCAT_PROC_STARTUP_TIMEOUT = 10000;
const SUPPORTED_FORMATS = ['brief', 'process', 'tag', 'thread', 'raw', 'time', 'threadtime', 'long'] as const;
const SUPPORTED_PRIORITIES = ['v', 'd', 'i', 'w', 'e', 'f', 's'] as const;
const DEFAULT_PRIORITY = 'v';
const DEFAULT_TAG = '*';
const DEFAULT_FORMAT = 'threadtime';
const TRACE_PATTERN = /W\/Trace/;
const EXECVP_ERR_PATTERN = /execvp\(\)/;

export interface LogcatOptions {
  adb: ADBExecutable;
  clearDeviceLogsOnStart?: boolean;
  debug?: boolean;
  debugTrace?: boolean;
  maxBufferSize?: number;
}

type LogFormat = (typeof SUPPORTED_FORMATS)[number];

export class Logcat extends EventEmitter {
  private readonly adb: ADBExecutable;
  private readonly clearLogs: boolean;
  private readonly debug?: boolean;
  private readonly debugTrace?: boolean;
  private readonly maxBufferSize: number;
  private readonly logs: LRUCache<number, [string, number]>;
  private logIndexSinceLastRequest: number | null;
  private proc: SubProcess | null;
  private startupResolver: (() => void) | null;

  constructor(opts: LogcatOptions) {
    super();
    this.adb = opts.adb;
    this.clearLogs = opts.clearDeviceLogsOnStart || false;
    this.debug = opts.debug;
    this.debugTrace = opts.debugTrace;
    this.maxBufferSize = opts.maxBufferSize || MAX_BUFFER_SIZE;
    this.logs = new LRUCache({
      max: this.maxBufferSize,
    });
    this.logIndexSinceLastRequest = null;
    this.proc = null;
    this.startupResolver = null;
  }

  /**
   * Starts capturing `adb logcat` output. Resolves once the first log line arrives,
   * the startup timeout elapses, or {@link stopCapture} is called (in which case
   * `startCapture` resolves cleanly even if `logcat` was not yet spawned).
   */
  async startCapture(opts: StartCaptureOptions = {}): Promise<void> {
    const {promise, resolve, reject} = Promise.withResolvers<void>();
    const state = this.createStartupState(resolve, reject);
    this.startupResolver = state.resolve;

    void (async () => {
      try {
        if (this.clearLogs) {
          await this.clear();
        }
        if (state.isSettled()) {
          return;
        }

        await this.spawnLogcatProcess(opts, state);
        if (!state.isSettled()) {
          // resolve after a timeout, even if no output was recorded
          state.armTimeout(LOGCAT_PROC_STARTUP_TIMEOUT);
        }
      } catch (e) {
        state.reject(e);
      }
    })();

    return await promise;
  }

  /**
   * Stops the active `adb logcat` process and settles any pending {@link startCapture}
   * call without waiting for the startup timeout.
   */
  async stopCapture(): Promise<void> {
    log.debug('Stopping logcat capture');
    const pendingResolver = this.startupResolver;
    this.startupResolver = null;
    try {
      if (!this.proc?.isRunning) {
        log.debug('Logcat already stopped');
        this.proc = null;
        return;
      }
      this.proc.removeAllListeners('exit');
      await this.proc.stop();
      this.proc = null;
    } finally {
      pendingResolver?.();
    }
  }

  getLogs(): LogEntry[] {
    const result: LogEntry[] = [];
    let recentLogIndex: number | null = null;
    for (const entry of this.logs.rentries()) {
      const [index, value] = entry;
      if (typeof index !== 'number' || !Array.isArray(value)) {
        continue;
      }
      const [message, timestamp] = value;
      // The first line has the index 0, so compare with null rather than test for a falsy value
      if (this.logIndexSinceLastRequest === null || index > this.logIndexSinceLastRequest) {
        recentLogIndex = index;
        result.push(toLogEntry(message, timestamp));
      }
    }
    if (Number.isInteger(recentLogIndex)) {
      this.logIndexSinceLastRequest = recentLogIndex;
    }
    return result;
  }

  getAllLogs(): LogEntry[] {
    const result: LogEntry[] = [];
    for (const value of this.logs.rvalues()) {
      if (!Array.isArray(value)) {
        continue;
      }
      const [message, timestamp] = value;
      result.push(toLogEntry(message, timestamp));
    }
    return result;
  }

  async clear(): Promise<void> {
    log.debug('Clearing logcat logs from device');
    try {
      const args = [...this.adb.defaultArgs, 'logcat', '-c'];
      await exec(this.adb.path, args);
    } catch (err) {
      const execErr = err as ExecError;
      log.warn(`Failed to clear logcat logs: ${execErr.stderr || execErr.message}`);
    }
  }

  private createStartupState(onResolve: () => void, onReject: (err: unknown) => void) {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (this.startupResolver === resolve) {
        this.startupResolver = null;
      }
    };
    const resolve = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      onResolve();
    };
    const reject = (err: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      onReject(err);
    };
    return {
      armTimeout(ms: number) {
        timer = setTimeout(resolve, ms);
      },
      isSettled: () => settled,
      resolve,
      reject,
    };
  }

  private async spawnLogcatProcess(
    opts: StartCaptureOptions,
    state: ReturnType<Logcat['createStartupState']>,
  ): Promise<void> {
    const {format = DEFAULT_FORMAT, filterSpecs = []} = opts;
    const cmd = [...this.adb.defaultArgs, 'logcat', '-v', requireFormat(format), ...formatFilterSpecs(filterSpecs)];
    log.debug(`Starting logs capture with command: ${util.quote([this.adb.path, ...cmd])}`);
    this.proc = new SubProcess(this.adb.path, cmd);
    this.proc.on('exit', (code, signal) => {
      log.error(`Logcat terminated with code ${code}, signal ${signal}`);
      this.proc = null;
      if (!state.isSettled()) {
        log.warn('Logcat not started. Continuing');
        state.resolve();
      }
    });
    this.proc.on('line-stderr', (line) => {
      if (!state.isSettled() && EXECVP_ERR_PATTERN.test(line)) {
        log.error('Logcat process failed to start');
        return state.reject(new Error(`Logcat process failed to start. stderr: ${line}`));
      }
      this.outputHandler(line, 'STDERR: ');
      state.resolve();
    });
    this.proc.on('line-stdout', (line) => {
      this.outputHandler(line);
      state.resolve();
    });
    await this.proc.start(0);
  }

  private outputHandler(logLine: string, prefix: string = ''): void {
    const timestamp = Date.now();
    const recentIndex = this.logs.keys().next().value ?? -1;
    this.logs.set(recentIndex + 1, [logLine, timestamp]);
    if (this.listenerCount('output')) {
      this.emit('output', toLogEntry(logLine, timestamp));
    }
    if (this.debug && (this.debugTrace || !TRACE_PATTERN.test(logLine))) {
      log.debug(prefix + logLine);
    }
  }
}

function requireFormat(format: string): LogFormat {
  if (!SUPPORTED_FORMATS.includes(format as LogFormat)) {
    log.info(`The format value '${format}' is unknown. Supported values are: ${SUPPORTED_FORMATS.join(', ')}`);
    log.info(`Defaulting to '${DEFAULT_FORMAT}'`);
    return DEFAULT_FORMAT;
  }
  return format as LogFormat;
}

function toLogEntry(message: string, timestamp: number): LogEntry {
  return {
    timestamp,
    level: 'ALL',
    message,
  };
}

function requireSpec(spec: string): string | null {
  const parts = spec.split(':');
  if (parts.length > 2) {
    log.warn(`The filter spec '${spec}' contains ':' in the tag and cannot be parsed by logcat. Skipping it`);
    return null;
  }
  const [tag, priority] = parts;
  let resultTag = tag;
  if (!resultTag) {
    log.info(`The tag value in spec '${spec}' cannot be empty`);
    log.info(`Defaulting to '${DEFAULT_TAG}'`);
    resultTag = DEFAULT_TAG;
  }
  if (!priority) {
    log.info(`The priority value in spec '${spec}' is empty. Defaulting to Verbose (${DEFAULT_PRIORITY})`);
    return `${resultTag}:${DEFAULT_PRIORITY}`;
  }
  if (!SUPPORTED_PRIORITIES.some((p) => priority.toLowerCase() === p.toLowerCase())) {
    log.info(
      `The priority value in spec '${spec}' is unknown. Supported values are: ${SUPPORTED_PRIORITIES.join(', ')}`,
    );
    log.info(`Defaulting to Verbose (${DEFAULT_PRIORITY})`);
    return `${resultTag}:${DEFAULT_PRIORITY}`;
  }
  return `${resultTag}:${priority}`;
}

function formatFilterSpecs(filterSpecs: string | string[]): string[] {
  if (!Array.isArray(filterSpecs)) {
    filterSpecs = [filterSpecs];
  }
  const result: string[] = [];
  for (const spec of filterSpecs) {
    if (!spec || typeof spec !== 'string' || spec.startsWith('-')) {
      continue;
    }
    for (const token of spec.split(/[\s,]+/)) {
      if (!token || token.startsWith('-')) {
        continue;
      }
      if (token.includes('\0')) {
        log.warn(`The filter spec '${token}' contains a NUL byte and cannot be passed to logcat. Skipping it`);
        continue;
      }
      const formatted = token.includes(':') ? requireSpec(token) : token;
      if (formatted !== null) {
        result.push(formatted);
      }
    }
  }
  return result;
}

export default Logcat;
