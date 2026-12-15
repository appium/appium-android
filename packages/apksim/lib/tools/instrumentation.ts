import {setTimeout as delay} from 'node:timers/promises';

import {SubProcess} from 'teen_process';

import type {ApkSim} from '../apksim.js';
import {ApkSimArgumentError, ApkSimCommandError} from '../errors.js';
import {log} from '../logger.js';
import type {InstrumentationOptions, InstrumentationRun} from '../types.js';
import {APKSIM_ARGS, getApkSimEnv} from './system-calls.js';

/** Start an instrumented VM. The caller checks readiness of services hosted by the runner. */
export async function startInstrumentation(this: ApkSim, opts: InstrumentationOptions): Promise<InstrumentationRun> {
  const {component, extras = {}, window, timeoutSeconds} = opts;
  if (!/^[\w.]+\/[\w.$]+$/.test(component)) {
    throw new ApkSimArgumentError(`Expected an instrumentation component in package/runner form, got '${component}'`);
  }
  const args = [...APKSIM_ARGS, 'am', '--instance', this.instance, 'instrument', '-w', '-r'];
  if (window) {
    args.push('--window');
  }
  if (timeoutSeconds !== undefined) {
    if (!Number.isSafeInteger(timeoutSeconds) || timeoutSeconds <= 0) {
      throw new ApkSimArgumentError('timeoutSeconds must be a positive integer');
    }
    args.push('--timeout', String(timeoutSeconds));
  }
  for (const [key, value] of Object.entries(extras)) {
    args.push('-e', key, value);
  }
  args.push(component);

  log.debug(`Starting '${component}' in apksim instance '${this.instance}'`);
  // The CLI launches the VM as a child. Give this invocation its own POSIX process
  // group so cancellation reaches the VM without stopping another instance.
  const proc = new SubProcess(this.androidCli, args, {env: getApkSimEnv(), detached: true});
  const exited: InstrumentationRun['exited'] = new Promise((resolve) => {
    proc.once('exit', (code, signal) => resolve({code, signal}));
  });
  try {
    await proc.start(0);
  } catch (cause) {
    throw new ApkSimCommandError('instrument', `Cannot start '${component}' in '${this.instance}'`, {cause});
  }
  let stopping: Promise<void> | undefined;
  return {
    process: proc,
    exited,
    stop() {
      return (stopping ??= stopInstrumentation(proc, exited));
    },
  };
}

async function stopInstrumentation(proc: SubProcess, exited: InstrumentationRun['exited']): Promise<void> {
  if (!proc.pid) {
    return;
  }
  const group = -proc.pid;
  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      process.kill(group, signal);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') {
        throw new ApkSimCommandError('instrument', `Cannot send ${signal} to instrumentation group ${-group}`, {
          cause: err,
        });
      }
    }
  };
  signalGroup('SIGTERM');
  if (!(await Promise.race([exited, delay(10_000, undefined, {ref: false})]))) {
    signalGroup('SIGKILL');
    await exited;
  }
}
