import {util} from '@appium/support';

import {ApkSimArgumentError} from '../errors.js';
import type {InstrumentationOptions, LaunchOptions, StartAppOptions} from '../types.js';
import {resolveApkPath} from './app-commands.js';

/** Validate the runner options and build literal arguments for am instrument. */
export function buildInstrumentationArgs(instance: string, opts: InstrumentationOptions): string[] {
  const {component, extras = {}} = opts ?? {};
  if (!util.hasContent(component) || !/^[\w.]+\/[\w.$]+$/.test(component)) {
    throw new ApkSimArgumentError('Expected an instrumentation component in package/runner form');
  }
  if (!util.isPlainObject(extras)) {
    throw new ApkSimArgumentError('extras must be an object containing string values');
  }
  const args = ['am', '--instance', instance, 'instrument', '-w', '-r'];
  args.push(...launchFlags(opts));
  for (const [key, value] of Object.entries(extras)) {
    if (!util.hasContent(key) || key.includes('\0') || typeof value !== 'string' || value.includes('\0')) {
      throw new ApkSimArgumentError('Expected a nonempty extra key and a string value without null bytes');
    }
    args.push('-e', key, value);
  }
  return [...args, component];
}

/** Build literal arguments for an APK file or the run subcommand. */
export async function buildAppArgs(instance: string, opts: StartAppOptions): Promise<string[]> {
  const {app, appPackage, appActivity, profile} = opts ?? {};
  if ((app === undefined) === (appPackage === undefined)) {
    throw new ApkSimArgumentError('Specify exactly one of app or appPackage');
  }
  const args: string[] = [];
  if (app !== undefined) {
    args.push(await resolveApkPath(app));
  } else {
    if (!util.hasContent(appPackage) || !/^\w+(?:\.\w+)*$/.test(appPackage)) {
      throw new ApkSimArgumentError('Invalid appPackage');
    }
    args.push('run', appPackage);
  }
  args.push('--instance', instance);
  if (appActivity !== undefined) {
    if (!util.hasContent(appActivity) || !/^\.?[\w$]+(?:\.[\w$]+)*$/.test(appActivity)) {
      throw new ApkSimArgumentError('Invalid appActivity');
    }
    args.push('--activity', appActivity);
  }
  if (profile !== undefined) {
    if (!util.hasContent(profile) || profile.startsWith('-') || profile.includes('\0')) {
      throw new ApkSimArgumentError('Invalid profile');
    }
    args.push('--profile', profile);
  }
  if (!opts.window) {
    args.push('--headless');
  }
  return [...args, ...launchFlags(opts)];
}

function launchFlags(opts: LaunchOptions): string[] {
  const args: string[] = [];
  const {window, timeoutSeconds, onStdoutLine, onStderrLine, env} = opts;
  if (window !== undefined && typeof window !== 'boolean') {
    throw new ApkSimArgumentError('window must be a boolean');
  }
  if ([onStdoutLine, onStderrLine].some((listener) => listener !== undefined && typeof listener !== 'function')) {
    throw new ApkSimArgumentError('Output listeners must be functions');
  }
  if (env !== undefined) {
    validateEnvironment(env);
  }
  if (window) {
    args.push('--window');
  }
  if (timeoutSeconds !== undefined) {
    if (!Number.isSafeInteger(timeoutSeconds) || timeoutSeconds <= 0) {
      throw new ApkSimArgumentError('timeoutSeconds must be a positive integer');
    }
    args.push('--timeout', String(timeoutSeconds));
  }
  return args;
}

function validateEnvironment(env: Record<string, string>) {
  if (!util.isPlainObject(env)) {
    throw new ApkSimArgumentError('Expected an environment object');
  }
  for (const [key, value] of Object.entries(env)) {
    if (!key || key.includes('=') || key.includes('\0') || typeof value !== 'string' || value.includes('\0')) {
      throw new ApkSimArgumentError('Expected valid environment variable names and string values without null bytes');
    }
  }
}
