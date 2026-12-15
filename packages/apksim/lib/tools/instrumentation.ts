import {SubProcess} from 'teen_process';

import type {ApkSim} from '../apksim.js';
import {ApkSimArgumentError, ApkSimCommandError} from '../errors.js';
import {log} from '../logger.js';
import type {InstrumentationOptions, InstrumentationRun} from '../types.js';
import {startProcess} from './process.js';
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
  const proc = new SubProcess(this.androidCli, args, {env: getApkSimEnv(), detached: true});
  if (opts.onStdoutLine) {
    proc.on('line-stdout', opts.onStdoutLine);
  }
  if (opts.onStderrLine) {
    proc.on('line-stderr', opts.onStderrLine);
  }
  try {
    return await startProcess(proc, 'instrument');
  } catch (cause) {
    throw new ApkSimCommandError('instrument', `Cannot start '${component}' in '${this.instance}'`, {cause});
  }
}
