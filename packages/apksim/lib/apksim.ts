import os from 'node:os';
import path from 'node:path';

import {fs} from '@appium/support';

import {ApkSimArgumentError, ApkSimEnvironmentError} from './errors.js';
import * as appCommands from './tools/app-commands.js';
import * as instrumentation from './tools/instrumentation.js';
import * as systemCalls from './tools/system-calls.js';
import type {ApkSimOptions} from './types.js';

export const DEFAULT_EXEC_TIMEOUT = 120_000;

export class ApkSim implements ApkSimOptions {
  readonly instance: string;
  readonly androidCli: string;
  readonly execTimeout: number;

  getVersion = systemCalls.getVersion;
  getCliVersion = systemCalls.getCliVersion;
  apksimExec = systemCalls.apksimExec;
  install = appCommands.install;
  listPackages = appCommands.listPackages;
  startInstrumentation = instrumentation.startInstrumentation;

  private constructor(opts: Required<ApkSimOptions>) {
    this.instance = opts.instance;
    this.androidCli = opts.androidCli;
    this.execTimeout = opts.execTimeout;
  }

  static isSupportedPlatform(): boolean {
    return (os.platform() === 'linux' && os.arch() === 'x64') || (os.platform() === 'darwin' && os.arch() === 'arm64');
  }

  /** Resolve the local Android CLI and verify that this build supports instrumentation. */
  static async create(opts: ApkSimOptions): Promise<ApkSim> {
    const {instance, androidCli = 'android', execTimeout = DEFAULT_EXEC_TIMEOUT} = opts ?? {};
    if (typeof instance !== 'string' || !/^\w[\w.-]*$/.test(instance)) {
      throw new ApkSimArgumentError(`Invalid apksim instance name '${String(instance)}'`);
    }
    if (typeof androidCli !== 'string' || !androidCli || androidCli.includes('\0')) {
      throw new ApkSimArgumentError('androidCli must be a nonempty executable name or path');
    }
    if (!Number.isInteger(execTimeout) || execTimeout <= 0 || execTimeout > 2_147_483_647) {
      throw new ApkSimArgumentError('execTimeout must be a positive 32-bit integer in milliseconds');
    }
    if (!ApkSim.isSupportedPlatform()) {
      const hint =
        os.platform() === 'win32'
          ? 'Run Node.js and the Android CLI inside x64 Linux under WSL 2.'
          : 'Use Linux x64 or macOS arm64.';
      throw new ApkSimEnvironmentError(`Unsupported apksim host '${os.platform()}/${os.arch()}'. ${hint}`);
    }
    let executable: string;
    try {
      executable = path.resolve(await fs.which(androidCli));
    } catch (cause) {
      throw new ApkSimEnvironmentError(`Could not find the Android CLI executable '${androidCli}'`, {cause});
    }
    const sim = new ApkSim({instance, androidCli: executable, execTimeout});
    const help = await sim.apksimExec(['help', 'am']);
    if (!/\binstrument\b/.test(help)) {
      throw new ApkSimEnvironmentError(`Android CLI '${executable}' does not advertise apksim instrumentation support`);
    }
    return sim;
  }
}
