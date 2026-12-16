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

/** Runner arguments and line handlers registered before launch. */
export interface InstrumentationOptions {
  /** Android instrumentation component in package/runner form. */
  component: string;
  /** Extra -e arguments passed to the instrumentation runner. */
  extras?: Record<string, string>;
  /** Show the app window. Instrumentation runs headless by default. */
  window?: boolean;
  /** Maximum runtime in seconds, enforced by apksim. */
  timeoutSeconds?: number;
  /** Receive stdout lines from launch, including output before startInstrumentation resolves. */
  onStdoutLine?: LineHandler;
  /** Receive stderr lines from launch. */
  onStderrLine?: LineHandler;
}

/** Lifecycle of a single instrumentation invocation. */
export interface InstrumentationRun {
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
