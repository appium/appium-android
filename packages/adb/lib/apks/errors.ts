/** The .apks bundle uses a feature that this implementation does not support. */
export class UnsupportedApksFeatureError extends Error {
  constructor(feature: string) {
    super(
      `The .apks bundle uses '${feature}', which is not supported yet. ` +
        `Please create the bundle without this feature or report an issue.`,
    );
    this.name = 'UnsupportedApksFeatureError';
  }
}

/** The device cannot be served by any variant in the bundle. */
export class IncompatibleDeviceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncompatibleDeviceError';
  }
}

/** The .apks archive or its table of contents is malformed. */
export class InvalidApksError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'InvalidApksError';
  }
}

/** The device state/properties cannot be retrieved or are invalid. */
export class DeviceSpecError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DeviceSpecError';
  }
}
