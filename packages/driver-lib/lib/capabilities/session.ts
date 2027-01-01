import type {AppiumLogger, DriverCaps, StringRecord} from '@appium/types';
import {errors} from 'appium/driver.js';

import {parseArray} from '../utils.js';
import type {AndroidDriverConstraints} from './constraints.js';

const APP_LIST_CAPS = ['otherApps', 'uninstallOtherPackages'] as const;

type ValidationLogger = Pick<AppiumLogger, 'warn' | 'errorWithException'>;

/**
 * Runs the session capability checks that the constraints cannot express.
 *
 * @param caps - The selected capabilities, without vendor prefixes
 * @param log - Logger that receives the error
 * @param firstMatch - The `firstMatch` candidates of the original request, if they should be checked
 * @throws {errors.InvalidArgumentError} If one of the app lists is not a string or an array of strings
 * @throws {Error} If both `appPackage` and `browserName` are provided
 */
export function validateSessionCapabilities(
  caps: DriverCaps<AndroidDriverConstraints>,
  log: ValidationLogger,
  firstMatch?: StringRecord[],
): void {
  validateAppLists(caps, log, firstMatch);

  if (caps.remoteAdbHost) {
    log.warn("The 'remoteAdbHost' capability is deprecated. Use 'adbHost' instead.");
  }

  validateBrowserName(caps, log);
}

/**
 * Checks both app lists in the selected capabilities and in every `firstMatch` candidate.
 * BaseDriver checks the candidates against the constraints only, and these do not describe the lists.
 */
function validateAppLists(
  caps: DriverCaps<AndroidDriverConstraints>,
  log: ValidationLogger,
  firstMatch?: StringRecord[],
): void {
  const candidates = firstMatch ?? [];
  for (const capName of APP_LIST_CAPS) {
    for (const value of [caps[capName], ...candidates.map((candidate) => candidate[`appium:${capName}`])]) {
      if (value == null) {
        continue;
      }
      try {
        parseArray(value);
      } catch (e) {
        throw log.errorWithException(
          new errors.InvalidArgumentError(`Could not parse "${capName}" capability: ${(e as Error).message}`),
        );
      }
    }
  }
}

function validateBrowserName(caps: DriverCaps<AndroidDriverConstraints>, log: ValidationLogger): void {
  if (!caps.browserName) {
    return;
  }
  if (caps.app) {
    // warn if the capabilities have both `app` and `browser, although this is common with selenium grid
    log.warn(`The desired capabilities should generally not include both an 'app' and a 'browserName'`);
  }
  if (caps.appPackage) {
    throw log.errorWithException(`The desired should not include both of an 'appPackage' and a 'browserName'`);
  }
}
