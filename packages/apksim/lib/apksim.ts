import os from 'node:os';
import path from 'node:path';

import {fs, logger, system, util} from '@appium/support';

import {ApkSimArgumentError, ApkSimEnvironmentError} from './errors.js';
import {parsePackageList, resolveApkPath, runCli} from './tools/app-commands.js';
import {buildAppArgs, buildInstrumentationArgs} from './tools/launch.js';
import {startProcess} from './tools/process.js';
import type {ApkSimOptions, ApkSimRun, StartAppOptions, InstrumentationOptions, InstrumentationRun} from './types.js';

/** Default timeout for a short-lived CLI command, in milliseconds. */
export const DEFAULT_EXEC_TIMEOUT = 120_000;
const ANDROID_CLI_ARGS = ['--no-metrics'];
const APKSIM_ARGS = [...ANDROID_CLI_ARGS, 'apksim', '--'];

/** Manage packages, apps and instrumentation for one named Android CLI simulator instance. */
export class ApkSim implements ApkSimOptions {
  readonly instance: string;
  /** @internal */
  readonly log: ReturnType<typeof logger.getLogger>;
  /** @internal */
  readonly androidCli: string;
  /** @internal */
  readonly execTimeout: number;

  /** Check host OS and CPU architecture without looking up the Android CLI. */
  static isSupportedPlatform(): boolean {
    // system.isLinux() also includes other Unix hosts, which apksim does not support.
    return (os.platform() === 'linux' && os.arch() === 'x64') || (system.isMac() && os.arch() === 'arm64');
  }

  /** Resolve the local Android CLI and verify that this build supports instrumentation. */
  static async create<T extends ApkSim>(this: typeof ApkSim & {prototype: T}, opts: ApkSimOptions): Promise<T> {
    const {instance, androidCli, execTimeout} = validateOptions(opts);
    if (!this.isSupportedPlatform()) {
      const hint = system.isWindows()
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

    const sim = new this({instance, androidCli: executable, execTimeout}) as T;
    let help: string;
    try {
      help = await sim.exec(['help', 'am']);
    } catch (cause) {
      throw new ApkSimEnvironmentError(`Cannot check instrumentation support in '${executable}'`, {cause});
    }
    if (!supportsInstrumentation(help)) {
      throw new ApkSimEnvironmentError(`Android CLI '${executable}' does not advertise apksim instrumentation support`);
    }
    return sim;
  }

  /** Return the simulator version, including the Android framework version. */
  getVersion(): Promise<string> {
    return this.exec(['version']);
  }

  /** Return the version of the Android CLI that launches the simulator. */
  getCliVersion(): Promise<string> {
    return runCli(this, ANDROID_CLI_ARGS, ['--version']);
  }

  /** Run a short-lived apksim command with literal arguments, including any required instance flag. */
  async exec(args: readonly string[]): Promise<string> {
    if (!Array.isArray(args) || !util.hasContent(args[0]) || !args[0].trim()) {
      throw new ApkSimArgumentError('Expected a nonempty apksim command');
    }
    for (const arg of args) {
      if (typeof arg !== 'string' || arg.includes('\0')) {
        throw new ApkSimArgumentError('Expected string arguments without null bytes');
      }
    }
    return runCli(this, APKSIM_ARGS, args);
  }

  /** Install or update a trusted local APK without clearing existing app data. */
  async install(apkPath: string): Promise<void> {
    const file = await resolveApkPath(apkPath);
    await this.exec(['install', '--instance', this.instance, file]);
  }

  /** List installed package names for this instance. */
  async listPackages(): Promise<string[]> {
    const output = await this.exec(['list', '--instance', this.instance, '--json']);
    return parsePackageList(output, this.instance);
  }

  /** Start a local APK or installed package. The caller checks app readiness. */
  async startApp(opts: StartAppOptions): Promise<ApkSimRun> {
    const args = await buildAppArgs(this.instance, opts);
    return startProcess(this, 'run', [...APKSIM_ARGS, ...args], {env: opts.env, lines: opts});
  }

  /** Start instrumentation. Check the runner's service separately for readiness. */
  async startInstrumentation(opts: InstrumentationOptions): Promise<InstrumentationRun> {
    const args = buildInstrumentationArgs(this.instance, opts);
    return startProcess(this, 'instrument', [...APKSIM_ARGS, ...args], {env: opts.env, lines: opts});
  }

  /** Initialize an instance with options resolved by {@link ApkSim.create}. */
  protected constructor(opts: Required<ApkSimOptions>) {
    this.instance = opts.instance;
    this.log = logger.getLogger(`ApkSim@${this.instance}`);
    this.androidCli = opts.androidCli;
    this.execTimeout = opts.execTimeout;
  }
}

function validateOptions(opts: ApkSimOptions): Required<ApkSimOptions> {
  const {instance, androidCli = 'android', execTimeout = DEFAULT_EXEC_TIMEOUT} = opts ?? {};
  if (!util.hasContent(instance) || !/^\w[\w.-]*$/.test(instance)) {
    throw new ApkSimArgumentError('Invalid apksim instance name');
  }
  if (!util.hasContent(androidCli) || androidCli.includes('\0')) {
    throw new ApkSimArgumentError('androidCli must be a nonempty executable name or path');
  }
  if (!Number.isInteger(execTimeout) || execTimeout <= 0 || execTimeout > 2_147_483_647) {
    throw new ApkSimArgumentError('execTimeout must be a positive 32-bit integer in milliseconds');
  }
  return {instance, androidCli, execTimeout};
}

function supportsInstrumentation(help: string): boolean {
  return help.split('\n').some((line) => {
    const [command, firstArg, placeholder, afterInstance] = line.trim().split(/\s+/, 4);
    if (command !== 'am') {
      return false;
    }

    // The CLI lists either "am instrument" or "am [--instance X] instrument".
    const hasInstance = firstArg === '[--instance' && placeholder?.endsWith(']') && placeholder.length > 1;
    const subcommand = hasInstance ? afterInstance : firstArg;
    return subcommand === 'instrument';
  });
}
