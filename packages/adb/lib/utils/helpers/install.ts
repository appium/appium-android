import {util} from '@appium/support';

export interface BuildInstallArgsOptions {
  replace?: boolean;
  allowTestPackages?: boolean;
  useSdcard?: boolean;
  grantPermissions?: boolean;
  partialInstall?: boolean;
  allowDowngrade?: boolean;
}

/**
 * Builds command-line arguments for `adb install`.
 *
 * @param _apiLevel - Unused. Kept for backward compatibility
 * @param options - Install options mapped to adb flags
 * @returns A list of install flags
 */
export function buildInstallArgs(_apiLevel: number, options: BuildInstallArgsOptions = {}): string[] {
  const result: string[] = [];

  if (!util.hasValue(options.replace) || options.replace) {
    result.push('-r');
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
