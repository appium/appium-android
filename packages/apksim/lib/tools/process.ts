import {setTimeout as delay} from 'node:timers/promises';

import {SubProcess} from 'teen_process';

import {ApkSimCommandError} from '../errors.js';
import {log} from '../logger.js';
import type {InstrumentationRun} from '../types.js';

const STOP_GRACE_MS = 1000;
const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;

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

  if (!signalGroup('SIGTERM')) {
    return;
  }
  // The launcher can exit while the VM ignores SIGTERM. Check the whole group.
  const deadline = performance.now() + STOP_GRACE_MS;
  while (signalGroup(0)) {
    if (performance.now() >= deadline) {
      signalGroup('SIGKILL');
      return;
    }
    await delay(25);
  }
}

/** Start a detached CLI and own its POSIX process group until the invocation ends. */
export async function startProcess(proc: SubProcess, command: string): Promise<InstrumentationRun> {
  const started = proc.start(0);
  // SubProcess clears proc on exit, which can happen before start() resolves.
  const child = proc.proc;
  if (!child?.pid) {
    await started;
    throw new ApkSimCommandError(command, 'Could not start the Android CLI');
  }
  const pid = child.pid;
  const exited: InstrumentationRun['exited'] = new Promise((resolve) => {
    child.once('close', (code, signal) => resolve({code, signal}));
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
      aborted.resolve(`Output exceeded ${MAX_OUTPUT_BYTES} bytes`);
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
