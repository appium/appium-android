import type {AppiumLogger, DriverCaps, StringRecord} from '@appium/types';
import {errors} from 'appium/driver.js';

import type {AndroidDriverConstraints} from './constraints.js';
import {parseArray} from './utils.js';

const APP_LIST_CAPS = ['otherApps', 'uninstallOtherPackages'] as const;

/**
 * Checks both app lists in the selected capabilities and in every `firstMatch` candidate.
 * BaseDriver checks the candidates against the constraints only, and these do not describe the lists.
 *
 * @param caps - The selected capabilities, without vendor prefixes
 * @param log - Logger that receives the error
 * @param firstMatch - The `firstMatch` candidates of the original request, if they should be checked
 * @throws {errors.InvalidArgumentError} If one of the lists is not a string or an array of strings
 */
export function validateAppLists(
  caps: DriverCaps<AndroidDriverConstraints>,
  log: Pick<AppiumLogger, 'errorWithException'>,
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
