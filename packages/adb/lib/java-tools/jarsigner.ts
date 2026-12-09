import path from 'node:path';

import {system, util} from '@appium/support';
import {exec} from 'teen_process';

import {log} from '../logger.js';
import {
  KEYPASS_ENV,
  STOREPASS_ENV,
  assertSafeKeyAlias,
  assertSecret,
  getJavaHome,
  redactExecError,
  redactSecrets,
  resolveKeystorePath,
} from '../utils/index.js';

export interface JarSignerOptions {
  keystorePath: unknown;
  keyAlias: unknown;
  keystorePassword: unknown;
  keyPassword: unknown;
}

/** Wrapper around the JDK `jarsigner`; all command line protection lives here. */
export class JarSigner {
  private constructor(
    private readonly keystorePath: string,
    private readonly keyAlias: string,
    private readonly keystorePassword: string,
    private readonly keyPassword: string,
  ) {}

  /**
   * @throws If any of the values is not acceptable for jarsigner or the keystore does not exist.
   */
  static async create(opts: JarSignerOptions): Promise<JarSigner> {
    // snapshot first: the validated values must be the ones used, even if opts changes during the await
    const {keystorePath, keyAlias, keystorePassword, keyPassword} = opts;
    assertSafeKeyAlias(keyAlias);
    assertSecret(keystorePassword, 'keystore password');
    assertSecret(keyPassword, 'key password');
    return new JarSigner(await resolveKeystorePath(keystorePath), keyAlias, keystorePassword, keyPassword);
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
