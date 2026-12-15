import path from 'node:path';

import {fs, util} from '@appium/support';

import {ApkSimArgumentError, ApkSimCommandError, ApkSimOutputError} from '../errors.js';
import type {ApkSimOptions} from '../types.js';
import {exec} from './process.js';

/** Return trimmed CLI output or report a command failure with bounded diagnostics. */
export async function runCli(sim: Required<ApkSimOptions>, command: string, args: string[]): Promise<string> {
  const result = await exec(sim.androidCli, args, {command, timeout: sim.execTimeout});
  // Install can report failure on stdout even when the launcher exits successfully.
  const installFailure = command === 'install' && result.stdout.match(/^Failure\b.*$/m)?.[0];
  if (result.code === 0 && !installFailure) {
    return result.stdout.trim();
  }

  const truncate = (text: string) => util.truncateString(text, 4096);
  const cause = {...result, stdout: truncate(result.stdout), stderr: truncate(result.stderr)};
  const detail =
    result.failure ||
    installFailure ||
    cause.stderr.trim() ||
    cause.stdout.trim() ||
    `Exited with ${result.signal ?? result.code}`;
  const message = `'${command}' failed for instance '${sim.instance}': ${truncate(detail)}`;
  throw new ApkSimCommandError(command, message, {cause, exitCode: result.code});
}

/** Resolve a trusted APK path and reject missing files and directories. */
export async function resolveApkPath(apkPath: string): Promise<string> {
  if (!util.hasContent(apkPath) || apkPath.includes('\0')) {
    throw new ApkSimArgumentError('Expected a nonempty local APK path');
  }
  const file = path.resolve(apkPath);
  const stat = await fs.stat(file).catch((cause) => {
    throw new ApkSimArgumentError(`Cannot access local APK file '${file}'`, {cause});
  });
  if (!stat.isFile()) {
    throw new ApkSimArgumentError(`Expected a local APK file at '${file}'`);
  }
  return file;
}

/** Read installed package names from the simulator's JSON response. */
export function parsePackageList(output: string, instance: string): string[] {
  const message = `Unexpected apksim package list for instance '${instance}'`;
  let packages: unknown;
  try {
    packages = JSON.parse(output);
  } catch (cause) {
    throw new ApkSimOutputError(message, {cause});
  }
  if (!Array.isArray(packages) || !packages.every((pkg) => util.hasContent(pkg?.packageName))) {
    throw new ApkSimOutputError(message);
  }
  return packages.map(({packageName}) => packageName);
}
