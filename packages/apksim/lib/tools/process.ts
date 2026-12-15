import {setTimeout as delay} from 'node:timers/promises';

import {timing, util} from '@appium/support';
import {SubProcess} from 'teen_process';

import {ApkSimCommandError} from '../errors.js';
import {log} from '../logger.js';
import type {InstrumentationRun} from '../types.js';

const STOP_GRACE_MS = 1000;
const MAX_OUTPUT_BYTES = 100 * util.MiB;

export const APKSIM_ARGS = ['--no-metrics', 'apksim', '--'] as const;

/** Enable apksim for the child process without changing the caller's environment. */
export function getApkSimEnv(): NodeJS.ProcessEnv {
  return {...process.env, ANDROID_CLI_APKSIM: '1'};
}

/** Start a detached CLI and own its POSIX process group until the invocation ends. */
export async function startProcess(proc: SubProcess, command: string): Promise<InstrumentationRun> {
  const started = proc.start(0);
  // SubProcess clears proc on exit, which can happen before start() resolves.
  const child = proc.proc;
  if (!child?.pid || child.pid <= 1) {
    await started;
    throw new ApkSimCommandError(command, 'Could not start the Android CLI');
  }
  const pid = child.pid;
  const exited: InstrumentationRun['exited'] = new Promise((resolve) => {
    // A process outside this group may have inherited the pipes. Allow pending
    // output to drain after launcher exit without waiting forever for its EOF.
    let drainTimer: NodeJS.Timeout;
    child.once('exit', () => {
      drainTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
      }, STOP_GRACE_MS);
    });
    child.once('close', (code, signal) => {
      clearTimeout(drainTimer);
      resolve({code, signal});
    });
  });
  let stopping: Promise<void> | undefined;
  async function stop(): Promise<void> {
    await (stopping ??= terminateGroup(pid, command));
    await exited;
  }
  // Clean up remaining children immediately on launcher exit. A later stop()
  // reuses this promise and never signals a potentially recycled group ID.
  child.once('exit', async () => {
    try {
      await stop();
    } catch (err) {
      log.warn(String(err));
    }
  });
  await started;
  return {process: proc, exited, stop};
}

/** Run a finite command with the same process ownership as instrumentation. */
export async function exec(
  executable: string,
  args: string[],
  {command, env, timeout}: {command: string; env: NodeJS.ProcessEnv; timeout: number},
) {
  const proc = new SubProcess(executable, args, {env, detached: true});
  const aborted = Promise.withResolvers<string>();
  let stdout = '';
  let stderr = '';
  let size = 0;
  proc.on('output', (out: string, err: string) => {
    size += Buffer.byteLength(out) + Buffer.byteLength(err);
    if (size > MAX_OUTPUT_BYTES) {
      aborted.resolve(`Output exceeded ${util.toReadableSizeString(MAX_OUTPUT_BYTES)}`);
      return;
    }
    stdout += out;
    stderr += err;
  });
  const run = await startProcess(proc, command);
  const timer = setTimeout(() => aborted.resolve(`Timed out after ${timeout} ms`), timeout);
  try {
    const result = await Promise.race([run.exited, aborted.promise]);
    await run.stop();
    return typeof result === 'string'
      ? {stdout, stderr, code: null, signal: null, failure: result}
      : {stdout, stderr, ...result};
  } finally {
    clearTimeout(timer);
  }
}

async function terminateGroup(pid: number, command: string): Promise<void> {
  function signalGroup(signal: NodeJS.Signals | 0): boolean {
    try {
      process.kill(-pid, signal);
      return true;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ESRCH') {
        return false;
      }
      throw new ApkSimCommandError(command, `Cannot signal apksim process group ${pid}`, {cause});
    }
  }

  // The launcher can exit while the VM ignores SIGTERM. Check the whole group.
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    if (!signalGroup(signal)) {
      return;
    }
    const timer = new timing.Timer().start();
    do {
      await delay(25);
      if (!signalGroup(0)) {
        return;
      }
    } while (timer.getDuration().asMilliSeconds < STOP_GRACE_MS);
  }
  throw new ApkSimCommandError(command, `Could not confirm exit of apksim process group ${pid}`);
}
