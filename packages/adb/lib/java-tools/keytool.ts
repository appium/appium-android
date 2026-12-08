import path from 'node:path';

import {fs, system, util} from '@appium/support';
import {exec} from 'teen_process';

import {log} from '../logger.js';
import type {KeystoreHash} from '../tools/types.js';
import {
  STOREPASS_ENV,
  absoluteKeystorePath,
  assertSecret,
  getJavaHome,
  isLauncherSafe,
  redactExecError,
  redactSecrets,
} from '../utils/index.js';

const ALIAS_HEADER = 'Alias name: ';
const HASH_NAMES: ReadonlyArray<keyof KeystoreHash> = ['sha512', 'sha256', 'sha1', 'md5'];

export interface KeyToolOptions {
  keystorePath: unknown;
  keyAlias: unknown;
  keystorePassword: unknown;
}

/**
 * A wrapper around the JDK `keytool` tool.
 *
 * All the protection of the command line lives here: the JDK launcher treats any `-J...` argument
 * as a JVM option (and expands `@argfiles`), so user-controlled values must never reach it as is.
 * Instances can only be created from validated values (see {@link KeyTool.create}).
 */
export class KeyTool {
  private constructor(
    private readonly keystorePath: string,
    private readonly keyAlias: string,
    private readonly keystorePassword: string,
  ) {}

  /**
   * @throws If any of the values is not acceptable for keytool.
   */
  static create(opts: KeyToolOptions): KeyTool {
    if (typeof opts.keyAlias !== 'string' || !opts.keyAlias) {
      throw new Error('The keystore alias must be a non-empty string');
    }
    assertSecret(opts.keystorePassword, 'keystore password');
    return new KeyTool(absoluteKeystorePath(opts.keystorePath), opts.keyAlias, opts.keystorePassword);
  }

  /**
   * Retrieve the certificate hashes of the key with the configured alias.
   *
   * @returns The hashes, where the keys are hash algorithm names and the values are lowercase hex strings.
   * @throws If the hashes cannot be retrieved.
   */
  async getCertHashes(): Promise<KeystoreHash> {
    if (!(await fs.exists(this.keystorePath))) {
      throw new Error(`Keystore: ${this.keystorePath} doesn't exist.`);
    }
    const keytool = path.resolve(await getJavaHome(), 'bin', `keytool${system.isWindows() ? '.exe' : ''}`);
    if (!(await fs.exists(keytool))) {
      throw new Error(`The keytool utility cannot be found at '${keytool}'`);
    }
    // An alias that the JDK launcher could treat as an option is never passed in argv:
    // the whole keystore is listed instead and the matching entry is picked from the output.
    const passAlias = isLauncherSafe(this.keyAlias);
    const args: string[] = [
      // keytool localizes its output, which is parsed below
      '-J-Duser.language=en',
      '-J-Duser.country=US',
      '-v',
      '-list',
      ...(passAlias ? ['-alias', this.keyAlias] : []),
      '-keystore',
      this.keystorePath,
      // the secret is passed via env to keep it out of the process list
      '-storepass:env',
      STOREPASS_ENV,
    ];
    log.info(`Running '${keytool}' with arguments: ${util.quote(redactSecrets(args))}`);
    let rawStdout: string;
    try {
      ({stdout: rawStdout} = await exec(keytool, args, {
        env: {...process.env, [STOREPASS_ENV]: this.keystorePassword},
      }));
    } catch (e) {
      throw redactExecError(e, keytool, args);
    }
    const stdout = passAlias ? rawStdout : extractAliasEntry(rawStdout, this.keyAlias);
    const result: KeystoreHash = {};
    for (const hashName of HASH_NAMES) {
      const match = new RegExp(`^\\s*${hashName}:\\s*([a-f0-9:]+)`, 'mi').exec(stdout);
      if (match) {
        result[hashName] = match[1].replace(/:/g, '').toLowerCase();
      }
    }
    if (util.isEmpty(result)) {
      log.debug(stdout);
      throw new Error('Cannot parse the hash value from the keytool output');
    }
    log.debug(`Keystore hash: ${JSON.stringify(result)}`);
    return result;
  }
}

/**
 * Extracts the entry of the given alias from the `keytool -v -list` output of a whole keystore.
 *
 * @throws If the alias is not present in the output.
 */
function extractAliasEntry(listing: string, keyAlias: string): string {
  const entries = listing.split(new RegExp(`^(?=${ALIAS_HEADER})`, 'm')).filter((x) => x.startsWith(ALIAS_HEADER));
  // only the fixed header is stripped, as aliases may contain trailing spaces
  const aliasOf = (entry: string) => entry.split(/\r?\n/, 1)[0].slice(ALIAS_HEADER.length);
  const entry =
    entries.find((x) => aliasOf(x) === keyAlias) ??
    entries.find((x) => aliasOf(x).toLowerCase() === keyAlias.toLowerCase());
  if (!entry) {
    throw new Error(`The '${keyAlias}' alias cannot be found in the keystore`);
  }
  return entry;
}
