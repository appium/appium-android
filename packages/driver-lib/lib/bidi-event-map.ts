import type {BidiEventMap} from '@appium/types';

/**
 * The BiDi events that the driver emits itself, see `DriverStatic.newBidiEvents`.
 * Driver-specific `appium:<automationName>` modules are declared by the drivers, not here.
 */
export const bidiEventMap: BidiEventMap = {
  log: {entryAdded: {}},
  // obsolete, see CONTEXT_UPDATED_EVENT_OBSOLETE
  appium: {contextUpdated: {}},
  'appium:mediaStream': {started: {}, formatChanged: {}, units: {}, ended: {}},
};
