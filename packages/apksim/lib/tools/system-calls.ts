import {exec} from 'teen_process';
import type {ExecError} from 'teen_process';

import type {ApkSim} from '../apksim.js';
import {log} from '../logger.js';

export const APKSIM_ARGS = ['--no-metrics', 'apksim', '--'] as const;

export function getApkSimEnv(): NodeJS.ProcessEnv {
  return {...process.env, ANDROID_CLI_APKSIM: '1'};
}

/** Run a short-lived apksim command. The caller supplies any instance flag. */
export async function apksimExec(this: ApkSim, args: string[]): Promise<string> {
  log.debug(`Running apksim '${args[0]}' for instance '${this.instance}'`);
  try {
    const {stdout} = await exec(this.androidCli, [...APKSIM_ARGS, ...args], {
      env: getApkSimEnv(),
      timeout: this.execTimeout,
    });
    return stdout.trim();
  } catch (cause) {
    const err = cause as ExecError;
    const detail = err.stderr?.trim() || err.stdout?.trim() || err.message;
    throw new Error(`apksim '${args[0]}' failed for instance '${this.instance}': ${detail}`, {cause});
  }
}

/** Return the full runtime version string, including the Android framework version. */
export async function getVersion(this: ApkSim): Promise<string> {
  return await this.apksimExec(['version']);
}

/** Return the version of the Android CLI which launched the simulator. */
export async function getCliVersion(this: ApkSim): Promise<string> {
  const {stdout} = await exec(this.androidCli, ['--no-metrics', '--version'], {
    env: getApkSimEnv(),
    timeout: this.execTimeout,
  });
  return stdout.trim();
}
