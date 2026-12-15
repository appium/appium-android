import type {ApkSim} from '../apksim.js';
import {ApkSimArgumentError, ApkSimCommandError} from '../errors.js';
import {log} from '../logger.js';
import {exec} from './process.js';

export const APKSIM_ARGS = ['--no-metrics', 'apksim', '--'] as const;

export function getApkSimEnv(): NodeJS.ProcessEnv {
  return {...process.env, ANDROID_CLI_APKSIM: '1'};
}

async function runCli(sim: ApkSim, command: string, args: string[]): Promise<string> {
  log.debug(`Running '${command}' for instance '${sim.instance}'`);
  let result: Awaited<ReturnType<typeof exec>>;
  try {
    result = await exec(sim.androidCli, args, {
      command,
      env: getApkSimEnv(),
      timeout: sim.execTimeout,
    });
  } catch (cause) {
    if (cause instanceof ApkSimCommandError) {
      throw cause;
    }
    throw new ApkSimCommandError(command, `Cannot run '${command}' for instance '${sim.instance}': ${String(cause)}`, {
      cause,
    });
  }
  const {code, stdout, stderr, signal, failure} = result;
  if (code !== 0) {
    const reason = command === 'install' && stdout.match(/^Failure\b.*$/m)?.[0];
    const detail = failure || reason || stderr.trim() || stdout.trim() || `Exited with ${signal ?? code}`;
    throw new ApkSimCommandError(command, `'${command}' failed for instance '${sim.instance}': ${detail}`, {
      cause: result,
      exitCode: code,
    });
  }
  return stdout.trim();
}

/** Run a short-lived apksim command. The caller supplies any instance flag. */
export async function apksimExec(this: ApkSim, args: string[]): Promise<string> {
  if (!Array.isArray(args) || !args[0] || args.some((arg) => typeof arg !== 'string' || arg.includes('\0'))) {
    throw new ApkSimArgumentError('Expected an apksim command and string arguments without null bytes');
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
