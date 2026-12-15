import path from 'node:path';

import {fs} from '@appium/support';

import type {ApkSim} from '../apksim.js';

/** Install or update a trusted local APK without clearing existing app data. */
export async function install(this: ApkSim, apkPath: string): Promise<void> {
  const file = path.resolve(apkPath);
  if (!(await fs.stat(file)).isFile()) {
    throw new Error(`Expected a local APK file at '${file}'`);
  }
  const output = await this.apksimExec(['install', '--instance', this.instance, file]);
  if (/^Failure\b/m.test(output)) {
    throw new Error(`Cannot install '${file}' in '${this.instance}': ${output}`);
  }
}

/** List installed package names for this instance. */
export async function listPackages(this: ApkSim): Promise<string[]> {
  const output = await this.apksimExec(['list', '--instance', this.instance, '--json']);
  const packages: unknown = JSON.parse(output);
  if (!Array.isArray(packages) || !packages.every((pkg) => typeof pkg?.packageName === 'string')) {
    throw new Error(`Unexpected apksim package list for instance '${this.instance}'`);
  }
  return packages.map(({packageName}) => packageName);
}
