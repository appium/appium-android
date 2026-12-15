import path from 'node:path';

import {fs} from '@appium/support';

import type {ApkSim} from '../apksim.js';
import {ApkSimArgumentError, ApkSimCommandError, ApkSimOutputError} from '../errors.js';

/** Install or update a trusted local APK without clearing existing app data. */
export async function install(this: ApkSim, apkPath: string): Promise<void> {
  if (typeof apkPath !== 'string' || !apkPath || apkPath.includes('\0')) {
    throw new ApkSimArgumentError('Expected a nonempty local APK path');
  }
  const file = path.resolve(apkPath);
  const stat = await fs.stat(file).catch((cause) => {
    throw new ApkSimArgumentError(`Cannot access local APK file '${file}'`, {cause});
  });
  if (!stat.isFile()) {
    throw new ApkSimArgumentError(`Expected a local APK file at '${file}'`);
  }
  const output = await this.apksimExec(['install', '--instance', this.instance, file]);
  if (/^Failure\b/m.test(output)) {
    throw new ApkSimCommandError('install', `Cannot install '${file}' in '${this.instance}': ${output}`, {exitCode: 0});
  }
}

/** List installed package names for this instance. */
export async function listPackages(this: ApkSim): Promise<string[]> {
  const output = await this.apksimExec(['list', '--instance', this.instance, '--json']);
  const message = `Unexpected apksim package list for instance '${this.instance}'`;
  let packages: unknown;
  try {
    packages = JSON.parse(output);
  } catch (cause) {
    throw new ApkSimOutputError(message, {cause});
  }
  if (!Array.isArray(packages) || !packages.every((pkg) => typeof pkg?.packageName === 'string')) {
    throw new ApkSimOutputError(message);
  }
  return packages.map(({packageName}) => packageName);
}
