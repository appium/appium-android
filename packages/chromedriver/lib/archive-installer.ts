import {randomUUID} from 'node:crypto';
import {copyFile, mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {fs, logger, zip} from '@appium/support';

import {assertKnownChromedriver, sha256File, trustChecksum} from './checksums.js';

const log = logger.getLogger('ChromedriverInstaller');

/**
 * Install a driver from a trusted ZIP stream and register its SHA-256 for future launches.
 * The caller selects the distribution source and is responsible for its authenticity.
 * @param opts.archive - ZIP bytes from the trusted download.
 * @param opts.executableName - Basename of the single regular file to install from the ZIP.
 * @param opts.destination - Path at which to publish the executable.
 * @param opts.trust - Whether to register the SHA-256 as trusted. Defaults to `true`.
 * If `false`, the executable must already be known (allowlisted or trusted), otherwise it is rejected
 * before anything is published, so an existing driver at the destination is never replaced by an unknown one.
 * @returns The destination path.
 */
export async function installDriverFromArchive(opts: {
  archive: AsyncIterable<Uint8Array>;
  executableName: string;
  destination: string;
  trust?: boolean;
}): Promise<string> {
  const {archive, executableName, destination, trust = true} = opts;
  const temporaryRoot = process.env.APPIUM_TMP_DIR || os.tmpdir();
  await fs.mkdirp(temporaryRoot);
  // tempDir.openDir() uses recursive mkdir and can reuse an existing directory.
  // Trust registration needs fresh, private staging under Appium's configured temporary root.
  const staging = await mkdtemp(path.resolve(temporaryRoot, 'driver-archive-'));
  try {
    await zip.extractStreamTo(archive, staging);
    const entries = await fs.readdir(staging, {recursive: true, withFileTypes: true});
    const matches = entries.filter((entry) => entry.isFile() && entry.name === executableName);
    if (matches.length !== 1) {
      throw new Error(`Expected one executable named '${executableName}' in the archive, found ${matches.length}`);
    }
    const executable = path.join(matches[0].parentPath, matches[0].name);
    if (!trust) {
      await assertKnownChromedriver(executable);
    }
    await publishDriver(executable, destination, trust);
    return destination;
  } finally {
    await fs.rimraf(staging);
  }
}

/**
 * Put an extracted driver in place in one step, so that parallel sessions never see it missing or incomplete.
 * @param executable - Path to the driver in a private temporary folder.
 * @param destination - Path at which to publish the driver.
 * @param trust - Whether to register the SHA-256 as trusted.
 */
export async function publishDriver(executable: string, destination: string, trust = true): Promise<void> {
  const sha256 = await sha256File(executable);
  await fs.chmod(executable, 0o755);
  const destinationDir = path.dirname(destination);
  await fs.mkdirp(destinationDir);
  // Publish a complete file even when staging and the destination are on different volumes.
  const pending = path.join(destinationDir, `.driver-${randomUUID()}`);
  try {
    await copyFile(executable, pending, fs.constants.COPYFILE_EXCL);
    // Keep the previous driver in place if the trust store cannot be updated.
    if (trust) {
      await trustChecksum(sha256);
    }
    try {
      await fs.rename(pending, destination);
    } catch (e) {
      // Windows cannot replace a running driver. That is fine if a parallel session has installed the same one
      if ((await sha256File(destination).catch(() => null)) !== sha256) {
        throw e;
      }
      log.debug(`The same driver already exists at '${destination}'. Keeping it: ${(e as Error).message}`);
    }
  } finally {
    await rm(pending, {force: true});
  }
}
