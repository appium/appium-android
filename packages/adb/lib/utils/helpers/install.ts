import {util} from '@appium/support';

export interface BuildInstallArgsOptions {
  replace?: boolean;
  allowTestPackages?: boolean;
  useSdcard?: boolean;
  grantPermissions?: boolean;
  partialInstall?: boolean;
  allowDowngrade?: boolean;
}

// `pm install -R` (disallow replacing) exists since Android 10
const NO_REPLACE_MIN_API_LEVEL = 29;

/**
 * Builds command-line arguments for `adb install`.
 *
 * @param apiLevel - The device API level
 * @param options - Install options mapped to adb flags
 * @returns A list of install flags
 */
export function buildInstallArgs(apiLevel: number, options: BuildInstallArgsOptions = {}): string[] {
  const result: string[] = [];

  if (!util.hasValue(options.replace) || options.replace) {
    result.push('-r');
  } else if (apiLevel >= NO_REPLACE_MIN_API_LEVEL) {
    // Modern Android replaces by default, so opting out must be explicit
    result.push('-R');
  }
  if (options.allowTestPackages) {
    result.push('-t');
  }
  if (options.useSdcard) {
    result.push('-s');
  }
  if (options.grantPermissions) {
    result.push('-g');
  }
  if (options.partialInstall) {
    result.push('-p');
  }
  if (options.allowDowngrade) {
    result.push('-d');
  }

  return result;
}
