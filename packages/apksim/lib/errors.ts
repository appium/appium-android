/** Base class for errors raised by the apksim wrapper. */
export class ApkSimError extends Error {
  /** Use the concrete error class name and preserve any supplied cause. */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** Invalid options or an inaccessible local APK. */
export class ApkSimArgumentError extends ApkSimError {}

/** The host or Android CLI cannot provide the required simulator features. */
export class ApkSimEnvironmentError extends ApkSimError {}

/** A CLI operation failed. The cause can be a process error or a command result. */
export class ApkSimCommandError extends ApkSimError {
  /** CLI operation that failed. */
  readonly command: string;
  /** Numeric exit status, null on interruption, or undefined when unavailable. */
  readonly exitCode?: number | null;

  /** Record the failed command and its exit code when available. */
  constructor(command: string, message: string, options?: ErrorOptions & {exitCode?: number | null}) {
    super(message, options);
    this.command = command;
    this.exitCode = options?.exitCode;
  }
}

/** The CLI succeeded but returned an unexpected response. */
export class ApkSimOutputError extends ApkSimError {}
