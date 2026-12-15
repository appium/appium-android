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
  /** Receive stdout lines from launch, including output before startInstrumentation resolves. */
  onStdoutLine?: (line: string) => void;
  /** Receive stderr lines from launch. */
  onStderrLine?: (line: string) => void;
}

export interface InstrumentationRun {
  /** Live process handle. Use the start options to capture output from the first line. */
  readonly process: SubProcess;
  /** Resolves after the CLI exits and its output streams close. */
  readonly exited: Promise<{code: number | null; signal: NodeJS.Signals | null}>;
  /** Stop this invocation. Calling stop again is safe. */
  stop(): Promise<void>;
}
