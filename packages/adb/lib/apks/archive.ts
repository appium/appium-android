import path from 'node:path';

import {fs, tempDir, zip} from '@appium/support';
import {fromBinary} from '@bufbuild/protobuf';

import {InvalidApksError} from './errors.js';
import type {BuildApksResult} from './proto/commands_pb.js';
import {BuildApksResultSchema} from './proto/commands_pb.js';

const TOC_ENTRY = 'toc.pb';

/**
 * Extracts only the given entries of a .apks archive, keeping their relative paths.
 *
 * @throws {InvalidApksError} If any of the entries is missing
 */
export async function extractApksEntries(apksPath: string, entries: Iterable<string>, dstDir: string): Promise<void> {
  const wanted = new Set(entries);
  const remaining = new Set(wanted);
  if (!wanted.size) {
    return;
  }
  await zip.readEntries(apksPath, async ({entry, extractEntryTo}) => {
    if (!wanted.has(entry.fileName)) {
      return;
    }
    await extractEntryTo(dstDir);
    remaining.delete(entry.fileName);
    return remaining.size > 0;
  });
  if (remaining.size) {
    throw new InvalidApksError(
      `${[...remaining].join(', ')} cannot be found in '${apksPath}'. Is it a valid .apks archive?`,
    );
  }
}

/** Reads and parses `toc.pb` of the .apks archive. */
export async function readToc(apksPath: string): Promise<BuildApksResult> {
  const tmpRoot = await tempDir.openDir();
  try {
    await extractApksEntries(apksPath, [TOC_ENTRY], tmpRoot);
    const content = await fs.readFile(path.join(tmpRoot, TOC_ENTRY));
    try {
      return fromBinary(BuildApksResultSchema, content);
    } catch (e) {
      throw new InvalidApksError(`Cannot parse ${TOC_ENTRY} of '${apksPath}': ${(e as Error).message}`, {cause: e});
    }
  } finally {
    await fs.rimraf(tmpRoot);
  }
}
