import {exec} from 'teen_process';
import type {ExecError} from 'teen_process';

import type {ApkSim} from '../apksim.js';
import {ApkSimArgumentError, ApkSimCommandError} from '../errors.js';
import {log} from '../logger.js';

export const APKSIM_ARGS = ['--no-metrics', 'apksim', '--'] as const;

export function getApkSimEnv(): NodeJS.ProcessEnv {
  return {...process.env, ANDROID_CLI_APKSIM: '1'};
}

async function runCli(sim: ApkSim, command: string, args: string[]): Promise<string> {
  log.debug(`Running '${command}' for instance '${sim.instance}'`);
  try {
    const {stdout} = await exec(sim.androidCli, args, {
      env: getApkSimEnv(),
      timeout: sim.execTimeout,
    });
    return stdout.trim();
  } catch (cause) {
    const err = cause as ExecError;
    const detail = err.stderr?.trim() || err.stdout?.trim() || err.message;
    throw new ApkSimCommandError(command, `'${command}' failed for instance '${sim.instance}': ${detail}`, {
      cause,
      exitCode: typeof err.code === 'number' || err.code === null ? err.code : undefined,
    });
  }
}

/** Run a short-lived apksim command. The caller supplies any instance flag. */
export async function apksimExec(this: ApkSim, args: string[]): Promise<string> {
  if (!args[0]) {
    throw new ApkSimArgumentError('An apksim command is required');
  }
  return await runCli(this, args[0], [...APKSIM_ARGS, ...args]);
}

/** Return the full runtime version string, including the Android framework version. */
export async function getVersion(this: ApkSim): Promise<string> {
  return await this.apksimExec(['version']);
}

/** Return the version of the Android CLI which launched the simulator. */
export async function getCliVersion(this: ApkSim): Promise<string> {
  return await runCli(this, '--version', ['--no-metrics', '--version']);
}
