import type {BidiEventMap} from '@appium/types';

/**
 * The BiDi events that the driver emits itself. Appium uses them to handle the subscriptions to them
 * on a BiDi connection that is proxied to another server, e.g. Chromedriver; `log.entryAdded` and the
 * obsolete `appium.contextUpdated` are only known to Appium through this map. The events of
 * the `appium:` modules, such as `appium:<automationName>.contextUpdated`, need no declaration, and
 * the older servers ignore this map.
 */
export const bidiEventMap: BidiEventMap = {
  log: {entryAdded: {}},
  // obsolete, see CONTEXT_UPDATED_EVENT_OBSOLETE
  appium: {contextUpdated: {}},
  'appium:mediaStream': {started: {}, formatChanged: {}, units: {}, ended: {}},
};
