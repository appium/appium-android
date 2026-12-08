import path from 'node:path';

import {system, util} from '@appium/support';
import {exec} from 'teen_process';

import {log} from '../logger.js';
import {getJavaHome, redactExecError, redactSecrets} from '../utils/index.js';
import {KEYPASS_ENV, STOREPASS_ENV, absoluteKeystorePath, assertSafeKeyAlias, assertSecret} from './keystore-guards.js';

export interface JarSignerOptions {
  keystorePath: unknown;
  keyAlias: unknown;
  keystorePassword: unknown;
  keyPassword: unknown;
}

/**
 * A wrapper around the JDK `jarsigner` tool.
 *
 * All the protection of the command line lives here: the JDK launcher treats any `-J...` argument
 * as a JVM option (and expands `@argfiles`), so user-controlled values must never reach it as is.
 * Instances can only be created from validated values (see {@link JarSigner.create}).
 */
export class JarSigner {
  private constructor(
    private readonly keystorePath: string,
    private readonly keyAlias: string,
    private readonly keystorePassword: string,
    private readonly keyPassword: string,
  ) {}

  /**
   * @throws If any of the values is not acceptable for jarsigner.
   */
  static create(opts: JarSignerOptions): JarSigner {
    assertSafeKeyAlias(opts.keyAlias);
    assertSecret(opts.keystorePassword, 'keystore password');
    assertSecret(opts.keyPassword, 'key password');
    return new JarSigner(
      absoluteKeystorePath(opts.keystorePath),
      opts.keyAlias,
      opts.keystorePassword,
      opts.keyPassword,
    );
  }

  /**
   * (Re)sign the given apk file with the keystore.
   *
   * @param apk - The path to the local apk file.
   * @throws If jarsigner fails.
   */
  async sign(apk: string): Promise<void> {
    const jarsigner = path.resolve(await getJavaHome(), 'bin', `jarsigner${system.isWindows() ? '.exe' : ''}`);
    const args = [
      '-sigalg',
      'MD5withRSA',
      '-digestalg',
      'SHA1',
      '-keystore',
      this.keystorePath,
      // secrets are passed via env to keep them out of the process list
      '-storepass:env',
      STOREPASS_ENV,
      '-keypass:env',
      KEYPASS_ENV,
      // an absolute path can never be interpreted as an option
      path.resolve(apk),
      this.keyAlias,
    ];
    log.debug(`Starting jarsigner: ${util.quote(redactSecrets([jarsigner, ...args]))}`);
    try {
      await exec(jarsigner, args, {
        env: {
          ...process.env,
          [STOREPASS_ENV]: this.keystorePassword,
          [KEYPASS_ENV]: this.keyPassword,
        },
      });
    } catch (e) {
      throw redactExecError(e, jarsigner, args);
    }
  }
}
