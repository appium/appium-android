import {getChromePkg} from './commands/context/helpers.js';
import {AndroidDriver} from './driver.js';
import {parseArray, requireArgs, runCleanup} from './utils.js';
export const utils = {
  getChromePkg,
  parseArray,
  requireArgs,
  runCleanup,
} as const;
export type * from './commands/types.js';
export {ANDROID_DRIVER_CONSTRAINTS as commonCapConstraints} from './capabilities/constraints.js';
export type {AndroidDriverCaps, AndroidDriverOpts, W3CAndroidDriverCaps} from './capabilities/types.js';
export * from './driver.js';
export * as doctor from './doctor/checks.js';

export default AndroidDriver;
