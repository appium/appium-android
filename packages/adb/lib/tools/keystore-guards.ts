import path from 'node:path';

import {fs} from '@appium/support';

/**
 * Names of the environment variables used to pass keystore secrets to the JDK/Android tools,
 * so they never appear in the process list.
 */
export const STOREPASS_ENV = 'APPIUM_ADB_STOREPASS';
export const KEYPASS_ENV = 'APPIUM_ADB_KEYPASS';

/**
 * The JDK launcher treats any `-J...` argument as a JVM option and expands `@argfiles`.
 *
 * @returns False if the value could be interpreted by the launcher as an option.
 */
export function isLauncherSafe(value: string): boolean {
  return !/^[-@]/.test(value);
}

/**
 * @throws If the alias is empty or could be interpreted as a launcher option.
 */
export function assertSafeKeyAlias(keyAlias: unknown): asserts keyAlias is string {
  if (typeof keyAlias !== 'string' || !keyAlias || !isLauncherSafe(keyAlias)) {
    throw new Error(`The keystore alias '${String(keyAlias)}' must not be empty or start with '-' or '@'`);
  }
}

/**
 * An empty string is a valid secret (e.g. a PKCS#12 keystore with an empty password).
 *
 * @throws If the value is not a string.
 */
export function assertSecret(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string') {
    throw new Error(`The ${name} must be a string`);
  }
}

/**
 * @returns The absolute keystore path (it can never be interpreted as an option).
 * @throws If the path is not set.
 */
export function absoluteKeystorePath(keystorePath: unknown): string {
  if (typeof keystorePath !== 'string' || !keystorePath) {
    throw new Error('The keystore path must be a non-empty string');
  }
  return path.resolve(keystorePath);
}

/**
 * @returns The absolute keystore path (it can never be interpreted as an option).
 * @throws If the path is not set or the keystore does not exist.
 */
export async function resolveKeystorePath(keystorePath: unknown): Promise<string> {
  const absPath = absoluteKeystorePath(keystorePath);
  if (!(await fs.exists(absPath))) {
    throw new Error(`Keystore: ${String(keystorePath)} doesn't exist.`);
  }
  return absPath;
}
