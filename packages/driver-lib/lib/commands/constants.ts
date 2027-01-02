/** Name of the native context; shared by the context and BiDi commands. */
export const NATIVE_WIN = 'NATIVE_APP';

// These constants are in sync with
// https://developer.apple.com/documentation/xctest/xcuiapplicationstate/xcuiapplicationstaterunningbackground?language=objc
export const APP_STATE = {
  NOT_INSTALLED: 0,
  NOT_RUNNING: 1,
  RUNNING_IN_BACKGROUND: 3,
  RUNNING_IN_FOREGROUND: 4,
} as const;

/** Device file that lists the apps granted the mock location permission. */
export const MOCK_APP_IDS_STORE = '/data/local/tmp/mock_apps.json';
