import type {SubProcess} from 'teen_process';

export interface ApkSimOptions {
  /** Each instance has its own installed packages and app data. */
  instance: string;
  /** Trusted Android CLI executable. Defaults to android on PATH. */
  androidCli?: string;
  /** Timeout in milliseconds for each short-lived CLI command. */
  execTimeout?: number;
}

export interface InstrumentationOptions {
  /** Android instrumentation component in package/runner form. */
  component: string;
  /** Extra -e arguments passed to the instrumentation runner. */
  extras?: Record<string, string>;
  /** Show the app window. Instrumentation runs headless by default. */
  window?: boolean;
  /** Maximum runtime in seconds, enforced by apksim. */
  timeoutSeconds?: number;
}

export interface InstrumentationRun {
  /** Subscribe to line-stdout and line-stderr events for runner output. */
  readonly process: SubProcess;
  /** Resolves even if the runner exits before the caller attaches listeners. */
  readonly exited: Promise<{code: number | null; signal: NodeJS.Signals | null}>;
  /** Stop this invocation. Calling stop again is safe. */
  stop(): Promise<void>;
}
