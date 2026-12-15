import {setTimeout as delay} from 'node:timers/promises';

import {timing, util} from '@appium/support';
import {SubProcess} from 'teen_process';

import {ApkSimCommandError} from '../errors.js';
import {log} from '../logger.js';
import type {InstrumentationOptions, InstrumentationRun} from '../types.js';

const STOP_GRACE_MS = 1000;
const MAX_OUTPUT_BYTES = 8 * util.MiB;

interface OutputHandlers extends Pick<InstrumentationOptions, 'onStdoutLine' | 'onStderrLine'> {
  onOutput?: (stdout: string, stderr: string) => void;
}

/** Output and termination status for a short-lived command. */
export interface CommandResult {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Reason the wrapper stopped the command, such as a timeout. */
  failure?: string;
}

/** Start the CLI in its own process group and register listeners before it can emit output. */
export async function startProcess(
  executable: string,
  command: string,
  args: string[],
  {onOutput, onStdoutLine, onStderrLine}: OutputHandlers,
): Promise<InstrumentationRun> {
  log.debug(`Starting Android CLI command '${command}'`);
  const proc = new SubProcess(executable, args, {
    detached: true,
    env: {...process.env, ANDROID_CLI_APKSIM: '1'},
  });
  if (onOutput) {
    proc.on('output', onOutput);
  }
  if (onStdoutLine) {
    proc.on('line-stdout', onStdoutLine);
  }
  if (onStderrLine) {
    proc.on('line-stderr', onStderrLine);
  }

  const started = proc.start(0);
  // The launcher can exit and clear proc.proc before start() resolves.
  const run = watchProcess(proc, command);
  try {
    await started;
  } catch (cause) {
    await run?.stop();
    if (cause instanceof ApkSimCommandError) {
      throw cause;
    }
    throw new ApkSimCommandError(command, `Cannot start Android CLI command '${command}'`, {cause});
  }
  if (!run) {
    throw new ApkSimCommandError(command, 'Could not start the Android CLI');
  }
  return run;
}

/** Collect both output streams until the command exits or hits its time or size limit. */
export async function exec(
  executable: string,
  args: string[],
  {command, timeout}: {command: string; timeout: number},
): Promise<CommandResult> {
  const aborted = Promise.withResolvers<string>();
  let stdout = '';
  let stderr = '';
  let size = 0;
  const run = await startProcess(executable, command, args, {
    onOutput(out, err) {
      size += Buffer.byteLength(out) + Buffer.byteLength(err);
      if (size > MAX_OUTPUT_BYTES) {
        aborted.resolve(`Output exceeded ${util.toReadableSizeString(MAX_OUTPUT_BYTES)}`);
        return;
      }
      stdout += out;
      stderr += err;
    },
  });
  const timer = setTimeout(() => aborted.resolve(`Timed out after ${timeout} ms`), timeout);
  try {
    const result = await Promise.race([aborted.promise, run.exited]);
    if (typeof result === 'string') {
      await run.stop();
      return {stdout, stderr, code: null, signal: null, failure: result};
    }
    return {stdout, stderr, ...result};
  } finally {
    clearTimeout(timer);
  }
}

function watchProcess(proc: SubProcess, command: string): InstrumentationRun | undefined {
  const child = proc.proc;
  if (!child?.pid || child.pid <= 1) {
    return;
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

  child.once('exit', async () => {
    // Drain pending output, but don't wait forever for pipes inherited by another group.
    const drainTimer = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, STOP_GRACE_MS);
    try {
      // Clean up any surviving VM immediately, before the group ID can be reused.
      await stop();
    } catch (err) {
      log.warn(String(err));
    } finally {
      clearTimeout(drainTimer);
    }
  });
  return {process: proc, exited, stop};
}

async function terminateGroup(pid: number, command: string): Promise<void> {
  // The launcher can exit while the VM ignores SIGTERM. Check the whole group.
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    try {
      process.kill(-pid, signal);
      const timer = new timing.Timer().start();
      do {
        await delay(25);
        process.kill(-pid, 0);
      } while (timer.getDuration().asMilliSeconds < STOP_GRACE_MS);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ESRCH') {
        return;
      }
      throw new ApkSimCommandError(command, `Cannot signal apksim process group ${pid}`, {cause});
    }
  }
  // A dead group can remain visible until the host's init process reaps its zombies.
  log.warn(`Apksim process group ${pid} is still visible after SIGKILL`);
}
