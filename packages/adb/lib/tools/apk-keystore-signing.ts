import path from 'node:path';

import {tempDir, fs, zip} from '@appium/support';
import type {ExecError} from 'teen_process';

import {JarSigner} from '../java-tools/jarsigner.js';
import {log} from '../logger.js';
import {KEYPASS_ENV, STOREPASS_ENV, assertSecret, resolveKeystorePath} from '../utils/index.js';

/** The part of ADB used for signing; keeps this module independent of the ADB class. */
export interface ApksignerHost {
  executeApksigner(args: string[], env?: Record<string, string>): Promise<string>;
}

export interface SigningOptions {
  /**
   * Whether to sign with jarsigner if apksigner fails (the default). It removes the old signature and
   * recompresses the whole apk, which breaks the stored entries and the alignment.
   */
  jarsignerFallback?: boolean;
}

/** The explicit keystore parameters used for signing. */
export interface SigningKeystore {
  keystorePath: string | undefined;
  keyAlias: string | undefined;
  keystorePassword: string | undefined;
  keyPassword: string | undefined;
}

/**
 * (Re)sign the given apk file with the given keystore, independently of the keystore properties of ADB.
 *
 * @param adb - The ADB instance (only `executeApksigner` is used)
 * @param apk - The full path to the local apk file.
 * @param keystore - The keystore parameters
 * @param opts - Signing options
 * @throws If signing fails.
 */
export async function signApkWithKeystore(
  adb: ApksignerHost,
  apk: string,
  keystore: SigningKeystore,
  opts: SigningOptions = {},
): Promise<void> {
  log.debug(`Signing '${apk}' with custom cert`);
  const keystorePath = await resolveKeystorePath(keystore.keystorePath);
  if (!(await fs.exists(apk))) {
    throw new Error(`'${apk}' doesn't exist.`);
  }

  try {
    assertSecret(keystore.keystorePassword, 'keystore password');
    assertSecret(keystore.keyPassword, 'key password');
  } catch (e) {
    throw new Error(`Could not sign with custom certificate. Original error: ${(e as Error).message}`, {cause: e});
  }

  try {
    // passwords are passed via env to keep them out of the process list
    await adb.executeApksigner(
      [
        'sign',
        '--ks',
        keystorePath,
        '--ks-key-alias',
        keystore.keyAlias as string,
        '--ks-pass',
        `env:${STOREPASS_ENV}`,
        '--key-pass',
        `env:${KEYPASS_ENV}`,
        apk,
      ],
      {[STOREPASS_ENV]: keystore.keystorePassword, [KEYPASS_ENV]: keystore.keyPassword},
    );
  } catch (err) {
    const error = err as ExecError;
    if (opts.jarsignerFallback === false) {
      throw new Error(
        `Could not sign with custom certificate. Original error: ${error.stderr || error.stdout || error.message}`,
        {cause: err},
      );
    }
    log.warn(
      `Cannot use apksigner tool for signing. Defaulting to jarsigner. ` +
        `Original error: ${error.stderr || error.stdout || error.message}`,
    );
    try {
      // validate before the apk is modified
      const jarsigner = await JarSigner.create({
        keystorePath,
        keyAlias: keystore.keyAlias,
        keystorePassword: keystore.keystorePassword,
        keyPassword: keystore.keyPassword,
      });
      if (await unsignApk(apk)) {
        log.debug(`'${apk}' has been successfully unsigned`);
      } else {
        log.debug(`'${apk}' does not need to be unsigned`);
      }
      await jarsigner.sign(apk);
    } catch (e) {
      const execErr = e as ExecError;
      throw new Error(`Could not sign with custom certificate. Original error: ${execErr.stderr || execErr.message}`, {
        cause: e,
      });
    }
  }
}

/**
 * Unsigns the given apk by removing the
 * META-INF folder recursively from the archive.
 * !!! The function overwrites the given apk after successful unsigning !!!
 *
 * @param apkPath The path to the apk
 * @returns `true` if the apk has been successfully
 * unsigned and overwritten
 * @throws if there was an error during the unsign operation
 */
export async function unsignApk(apkPath: string): Promise<boolean> {
  const tmpRoot = await tempDir.openDir();
  const metaInfFolderName = 'META-INF';
  try {
    let hasMetaInf = false;
    await zip.readEntries(apkPath, ({entry}) => {
      hasMetaInf = entry.fileName.startsWith(`${metaInfFolderName}/`);
      // entries iteration stops after `false` is returned
      return !hasMetaInf;
    });
    if (!hasMetaInf) {
      return false;
    }
    const tmpZipRoot = path.resolve(tmpRoot, 'apk');
    await zip.extractAllTo(apkPath, tmpZipRoot);
    await fs.rimraf(path.resolve(tmpZipRoot, metaInfFolderName));
    const tmpResultPath = path.resolve(tmpRoot, path.basename(apkPath));
    await zip.toArchive(tmpResultPath, {
      cwd: tmpZipRoot,
    });
    await fs.unlink(apkPath);
    await fs.mv(tmpResultPath, apkPath);
    return true;
  } finally {
    await fs.rimraf(tmpRoot);
  }
}
