/** Settings for one named simulator instance. */
export interface ApkSimOptions {
  /** Each instance has its own installed packages and app data. */
  instance: string;
  /** Trusted Android CLI executable. Defaults to android on PATH. */
  androidCli?: string;
  /** Timeout for each short-lived CLI command. Defaults to 120,000 ms. */
  execTimeout?: number;
}

/**
 * Line handlers can be async. Errors and rejections are logged without interrupting the run.
 * Neither output delivery nor process exit waits for handlers to finish.
 */
type LineHandler = (line: string) => void | Promise<void>;

/** Shared options for launching apps and instrumentation. */
export interface LaunchOptions {
  /**
   * Child process overrides. Never derive these from client input. Variables such as
   * LD_PRELOAD, DYLD_INSERT_LIBRARIES, PATH, NODE_OPTIONS and JAVA_TOOL_OPTIONS
   * can execute arbitrary code as the user running the CLI.
   */
  env?: Record<string, string>;
  /** Show the app window. Defaults to headless. */
  window?: boolean;
  /** Maximum runtime in seconds, enforced by apksim. */
  timeoutSeconds?: number;
  /** Receive stdout lines from launch, including output before the launch promise resolves. */
  onStdoutLine?: LineHandler;
  /** Receive stderr lines from launch. */
  onStderrLine?: LineHandler;
}

/** Launch either a local APK or an installed package. */
export type StartAppOptions = LaunchOptions & {
  /** Optional entry activity, relative or fully qualified. */
  appActivity?: string;
  /** Simulator display profile name or trusted profile file. */
  profile?: string;
} & (
    | {
        /** Trusted local APK to install and launch. */
        app: string;
        appPackage?: never;
      }
    | {
        /** Already installed package to launch with `run`. */
        appPackage: string;
        app?: never;
      }
  );

/** Runner arguments and line handlers registered before launch. */
export interface InstrumentationOptions extends LaunchOptions {
  /** Android instrumentation component in package/runner form. */
  component: string;
  /** Extra -e arguments passed to the instrumentation runner. */
  extras?: Record<string, string>;
}

/** Lifecycle of a single app or instrumentation invocation. */
export interface ApkSimRun {
  /** Observe the launcher. Use stop() on the run to clean up the whole process group. */
  readonly process: {
    /** Launcher PID at startup. */
    readonly pid: number;
    /** Whether the launcher is still running. */
    readonly isRunning: boolean;
  };
  /** Resolves after the CLI exits and its output streams close. */
  readonly exited: Promise<{code: number | null; signal: NodeJS.Signals | null}>;
  /** Stop this invocation. Calling stop again is safe. */
  stop(): Promise<void>;
}

/** Lifecycle of an instrumentation invocation. */
export type InstrumentationRun = ApkSimRun;
