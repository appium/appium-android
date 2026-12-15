import {util} from '@appium/support';

import {ApkSimArgumentError} from '../errors.js';
import type {InstrumentationOptions} from '../types.js';

/** Validate the runner options and build literal arguments for am instrument. */
export function instrumentationArgs(instance: string, opts: InstrumentationOptions): string[] {
  const {component, extras = {}, window, timeoutSeconds, onStdoutLine, onStderrLine} = opts ?? {};
  if (!util.hasContent(component) || !/^[\w.]+\/[\w.$]+$/.test(component)) {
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
  if (!util.isPlainObject(extras)) {
    throw new ApkSimArgumentError('extras must be an object containing string values');
  }
  const args = ['am', '--instance', instance, 'instrument', '-w', '-r'];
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
    if (!util.hasContent(key) || key.includes('\0') || typeof value !== 'string' || value.includes('\0')) {
      throw new ApkSimArgumentError('Expected a nonempty extra key and a string value without null bytes');
    }
    args.push('-e', key, value);
  }
  return [...args, component];
}
