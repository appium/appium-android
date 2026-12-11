/** The .aab bundle uses a feature that this implementation does not support. */
export class UnsupportedBundleError extends Error {
  constructor(reason: string) {
    super(
      `The .aab bundle cannot be converted to a universal .apk: ${reason}. ` +
        `Please build the bundle without this feature or report an issue.`,
    );
    this.name = 'UnsupportedBundleError';
  }
}

/** The .aab archive or its content is malformed. */
export class InvalidBundleError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'InvalidBundleError';
  }
}
