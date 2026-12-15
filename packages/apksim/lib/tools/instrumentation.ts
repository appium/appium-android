import {SubProcess} from 'teen_process';

import type {ApkSim} from '../apksim.js';
import {ApkSimArgumentError, ApkSimCommandError} from '../errors.js';
import {log} from '../logger.js';
import type {InstrumentationOptions, InstrumentationRun} from '../types.js';
import {startProcess} from './process.js';
import {APKSIM_ARGS, getApkSimEnv} from './system-calls.js';

/** Start an instrumented VM. The caller checks readiness of services hosted by the runner. */
export async function startInstrumentation(this: ApkSim, opts: InstrumentationOptions): Promise<InstrumentationRun> {
  const {component, extras = {}, window, timeoutSeconds, onStdoutLine, onStderrLine} = opts ?? {};
  if (typeof component !== 'string' || !/^[\w.]+\/[\w.$]+$/.test(component)) {
    throw new ApkSimArgumentError(
      `Expected an instrumentation component in package/runner form, got '${String(component)}'`,
    );
  }
  if (window !== undefined && typeof window !== 'boolean') {
    throw new ApkSimArgumentError('window must be a boolean');
  }
  if ([onStdoutLine, onStderrLine].some((listener) => listener !== undefined && typeof listener !== 'function')) {
    throw new ApkSimArgumentError('Output listeners must be functions');
  }
  if (!extras || typeof extras !== 'object' || Array.isArray(extras)) {
    throw new ApkSimArgumentError('extras must be an object containing string values');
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
    if (!key || key.includes('\0') || typeof value !== 'string' || value.includes('\0')) {
      throw new ApkSimArgumentError('Expected a nonempty extra key and a string value without null bytes');
    }
    args.push('-e', key, value);
  }
  args.push(component);

  log.debug(`Starting '${component}' in apksim instance '${this.instance}'`);
  const proc = new SubProcess(this.androidCli, args, {env: getApkSimEnv(), detached: true});
  if (onStdoutLine) {
    proc.on('line-stdout', onStdoutLine);
  }
  if (onStderrLine) {
    proc.on('line-stderr', onStderrLine);
  }
  try {
    return await startProcess(proc, 'instrument');
  } catch (cause) {
    throw new ApkSimCommandError('instrument', `Cannot start '${component}' in '${this.instance}'`, {cause});
  }
}
