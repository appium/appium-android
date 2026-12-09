import crypto from 'node:crypto';
import path from 'node:path';

import {fs, tempDir, util} from '@appium/support';
import {AsyncLock} from 'asyncbox';
import {LRUCache} from 'lru-cache';

import {InvalidBundleError, UnsupportedBundleError} from '../aab/errors.js';
import {buildUniversalApk} from '../aab/universal.js';
import type {ADB} from '../adb.js';
import {log} from '../logger.js';
import {signApkWithKeystore} from './apk-signing.js';
import type {ApkCreationOptions, StringRecord} from './types.js';

const AAB_CACHE = new LRUCache<string, string>({
  max: 10,
  dispose: (extractedFilesRoot) => fs.rimraf(extractedFilesRoot),
});
const AAB_CACHE_GUARD = new AsyncLock();

process.on('exit', () => {
  if (!AAB_CACHE.size) {
    return;
  }

  const paths = [...AAB_CACHE.values()];
  log.debug(`Performing cleanup of ${paths.length} cached .aab ` + util.pluralize('package', paths.length));
  for (const appPath of paths) {
    try {
      // Asynchronous calls are not supported in onExit handler
      fs.rimrafSync(appPath);
    } catch (e) {
      log.warn((e as Error).message);
    }
  }
});

/**
 * Builds a universal .apk from the given .aab package, the same way
 * `bundletool build-apks --mode=universal` does it, but without bundletool.jar.
 * The .apk is signed with apksigner using the given keystore or the default certificate.
 *
 * @param aabPath Full path to the source .aab package
 * @param opts Options for APK creation
 * @returns The path to the resulting universal .apk. The .apk is stored in the internal cache
 * by default.
 * @throws {Error} If there was an error while creating the universal .apk
 */
export async function extractUniversalApk(this: ADB, aabPath: string, opts: ApkCreationOptions = {}): Promise<string> {
  if (!(await fs.exists(aabPath))) {
    throw new Error(`The file at '${aabPath}' either does not exist or is not accessible`);
  }

  const aabName = path.basename(aabPath);
  const apkName = aabName.substring(0, aabName.length - path.extname(aabName).length) + '.apk';
  return await AAB_CACHE_GUARD.acquire(aabPath, async () => {
    const aabHash = await fs.hash(aabPath);
    const {keystore, keystorePassword, keyAlias, keyPassword} = opts;
    let cacheHash = aabHash;
    if (keystore) {
      if (!(await fs.exists(keystore))) {
        throw new Error(`The keystore file at '${keystore}' either does not exist or is not accessible`);
      }
      if (!keystorePassword || !keyAlias || !keyPassword) {
        throw new Error(
          'It is mandatory to also provide keystore password, key alias, ' +
            'and key password if the keystore path is set',
        );
      }
      const keystoreHash = await fs.hash(keystore);
      const keyAliasHash = crypto.createHash('sha1');
      keyAliasHash.update(keyAlias);
      cacheHash = [cacheHash, keystoreHash, keyAliasHash.digest('hex')].join(':');
    }
    log.debug(`Calculated the cache key for '${aabPath}': ${cacheHash}`);
    if (AAB_CACHE.has(cacheHash)) {
      const cachedRoot = AAB_CACHE.get(cacheHash);
      if (cachedRoot) {
        const resultPath = path.resolve(cachedRoot, apkName);
        if (await fs.exists(resultPath)) {
          return resultPath;
        }
      }
      AAB_CACHE.delete(cacheHash);
    }

    const tmpRoot = await tempDir.openDir();
    const resultPath = path.join(tmpRoot, apkName);
    try {
      await this.initAapt2();
      log.debug(`Preparing the universal .apk from '${aabPath}'`);
      await buildUniversalApk(aabPath, resultPath, {aapt2Path: (this.binaries as StringRecord).aapt2});
      if (keystore) {
        await signApkWithKeystore(
          this,
          resultPath,
          {
            keystorePath: keystore,
            keyAlias,
            keystorePassword,
            keyPassword,
          },
          {jarsignerFallback: false},
        );
      } else {
        await this.signWithDefaultCert(resultPath);
      }
      AAB_CACHE.set(cacheHash, tmpRoot);
      return resultPath;
    } catch (e) {
      await fs.rimraf(tmpRoot);
      // The typed errors are already descriptive and callers may want to tell them apart
      if (e instanceof InvalidBundleError || e instanceof UnsupportedBundleError) {
        throw e;
      }
      throw new Error(`Cannot build a universal .apk from '${aabPath}'. Original error: ${(e as Error).message}`, {
        cause: e,
      });
    }
  });
}
