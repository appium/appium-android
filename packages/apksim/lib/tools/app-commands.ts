import path from 'node:path';

import {fs, util} from '@appium/support';

import {ApkSimArgumentError, ApkSimCommandError, ApkSimOutputError} from '../errors.js';
import type {ApkSimOptions} from '../types.js';
import {exec} from './process.js';

const INSTALL_FAILURE_PREFIXES = ['Failure ', 'Failure\t', 'Failure:', 'Failure['];

/** Return trimmed CLI output or report a command failure with bounded diagnostics. */
export async function runCli(
  sim: Required<ApkSimOptions>,
  prefix: readonly string[],
  args: readonly string[],
): Promise<string> {
  const {command, instance} = describeCommand(args);
  const result = await exec(sim.androidCli, [...prefix, ...args], {command, timeout: sim.execTimeout});
  const installFailure =
    command === 'install' && (findInstallFailure(result.stdout) ?? findInstallFailure(result.stderr));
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
  const target = instance ? ` for instance '${instance}'` : '';
  const message = `'${command}' failed${target}: ${truncate(detail)}`;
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
  if (!Array.isArray(packages)) {
    throw new ApkSimOutputError(message);
  }
  return packages.map((pkg) => {
    const name = pkg?.packageName;
    if (!util.hasContent(name) || name !== name.trim()) {
      throw new ApkSimOutputError(message);
    }
    return name;
  });
}

// Later occurrences of --instance may be app arguments or instrumentation extras.
function describeCommand([first, second, third]: readonly string[]) {
  if (first === '--instance' && third) {
    return {command: third, instance: second};
  }
  return {command: first, instance: second === '--instance' ? third : undefined};
}

// The CLI can print a failure even when install exits with code zero.
function findInstallFailure(output: string): string | undefined {
  for (const line of output.split('\n')) {
    const message = line.trim();
    if (message === 'Failure' || INSTALL_FAILURE_PREFIXES.some((prefix) => message.startsWith(prefix))) {
      return message;
    }
  }
}
