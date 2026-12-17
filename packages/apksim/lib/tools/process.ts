import {setTimeout as delay} from 'node:timers/promises';

import {type logger, timing, util} from '@appium/support';
import {SubProcess} from 'teen_process';

import {ApkSimCommandError} from '../errors.js';
import type {ApkSimOptions, LaunchOptions, ApkSimRun} from '../types.js';

const STOP_GRACE_MS = 1000;
const MAX_OUTPUT_BYTES = 8 * util.MiB;

type Log = ReturnType<typeof logger.getLogger>;

/** Resolved CLI options and the logger for one simulator instance. */
export interface CliContext extends Required<ApkSimOptions> {
  readonly log: Log;
}

type LineHandlers = Pick<LaunchOptions, 'onStdoutLine' | 'onStderrLine'>;
interface ProcessOptions {
  env?: LaunchOptions['env'];
  lines?: LineHandlers;
  output?: (stdout: string, stderr: string) => void;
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
  {androidCli, log}: CliContext,
  command: string,
  args: string[],
  {env, lines, output}: ProcessOptions,
): Promise<ApkSimRun> {
  log.debug(`Starting Android CLI command '${command}'`);
  const proc = new SubProcess(androidCli, args, {
    detached: true,
    env: {...process.env, ...env, ANDROID_CLI_APKSIM: '1'},
  });
  if (output) {
    proc.on('output', output);
  }
  if (lines) {
    attachLineHandlers(proc, lines, log);
  }

  const started = proc.start(0);
  // The launcher can exit and clear proc.proc before start() resolves.
  const run = watchProcess(proc, command, log);
  try {
    await started;
  } catch (cause) {
    await stopQuietly(log, run);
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
export async function exec(sim: CliContext, args: string[], command: string): Promise<CommandResult> {
  const {log, execTimeout: timeout} = sim;
  const aborted = Promise.withResolvers<string>();
  let stdout = '';
  let stderr = '';
  let size = 0;
  const run = await startProcess(sim, command, args, {
    output(out, err) {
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
  const result = await Promise.race([aborted.promise, run.exited]).finally(() => clearTimeout(timer));
  if (typeof result === 'string') {
    await stopQuietly(log, run);
    return {stdout, stderr, code: null, signal: null, failure: result};
  }
  // The exit handler already reports cleanup failures. Preserve the CLI result.
  await run.stop().catch(() => {});
  return {stdout, stderr, ...result};
}

function attachLineHandlers(proc: SubProcess, {onStdoutLine, onStderrLine}: LineHandlers, log: Log) {
  for (const [event, listener] of [
    ['line-stdout', onStdoutLine],
    ['line-stderr', onStderrLine],
  ] as const) {
    if (!listener) {
      continue;
    }
    proc.on(event, async (line: string) => {
      try {
        await listener(line);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Callback failed';
        log.warn(`Error in ${event} handler: ${util.truncateString(reason, 4096)}`);
      }
    });
  }
}

function watchProcess(proc: SubProcess, command: string, log: Log): ApkSimRun | undefined {
  const child = proc.proc;
  if (!child?.pid || child.pid <= 1) {
    return;
  }
  const pid = child.pid;
  const exited: ApkSimRun['exited'] = new Promise((resolve) => {
    child.once('close', (code, signal) => resolve({code, signal}));
  });

  let stopping: Promise<void> | undefined;
  const run = {
    process: {
      pid,
      get isRunning() {
        return proc.isRunning;
      },
    },
    exited,
    async stop() {
      await (stopping ??= terminateGroup(pid, command, log));
      await exited;
    },
  };

  child.once('exit', async () => {
    // Drain pending output, but don't wait forever for pipes inherited by another group.
    const drainTimer = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, STOP_GRACE_MS);
    child.once('close', () => clearTimeout(drainTimer));
    if (!stopping) {
      await stopQuietly(log, run);
    }
  });
  return run;
}

// Internal cleanup must preserve the original failure. Explicit stop() still rejects.
async function stopQuietly(log: Log, run?: ApkSimRun): Promise<void> {
  try {
    await run?.stop();
  } catch (err) {
    log.warn(String(err));
  }
}

// SubProcess.stop() signals only the launcher and loses its handle on exit.
// Its VM can outlive it, so retain the group ID and signal the entire group.
async function terminateGroup(pid: number, command: string, log: Log): Promise<void> {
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
