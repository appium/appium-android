import type {CapsToNSCaps, DriverCaps, DriverOpts, NSDriverCaps, W3CDriverCaps} from '@appium/types';

import type {AndroidDriverConstraints} from './constraints.js';

/** The capabilities that {@linkcode AndroidDriverConstraints} can only type as `unknown` */
type AppListCaps = {
  otherApps?: string | string[];
  uninstallOtherPackages?: string | string[];
};
type NSAndroidDriverCaps = NSDriverCaps<AndroidDriverConstraints> & CapsToNSCaps<AppListCaps>;
/** Session capabilities without vendor prefixes */
export type AndroidDriverCaps = DriverCaps<AndroidDriverConstraints> & AppListCaps;
/**
 * Capabilities of a W3C session request. `firstMatch` is redeclared with a single item type, because
 * callbacks over an intersection of arrays only see the item type of the first array.
 */
export type W3CAndroidDriverCaps = Omit<W3CDriverCaps<AndroidDriverConstraints>, 'alwaysMatch' | 'firstMatch'> & {
  alwaysMatch?: NSAndroidDriverCaps;
  firstMatch?: NSAndroidDriverCaps[];
};
/**
 * Driver options. `AndroidDriver.opts` has the type derived from the constraints of the driver,
 * so cast it to this type to read `otherApps` or `uninstallOtherPackages`.
 */
export type AndroidDriverOpts = DriverOpts<AndroidDriverConstraints> & AppListCaps;
