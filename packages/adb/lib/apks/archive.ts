import path from 'node:path';

import {fs, tempDir, zip} from '@appium/support';
import {fromBinary, fromJsonString} from '@bufbuild/protobuf';

import {InvalidApksError} from './errors.js';
import type {BuildApksResult} from './proto/commands_pb.js';
import {BuildApksResultSchema} from './proto/commands_pb.js';

const TOC_PB = 'toc.pb';
const TOC_JSON = 'toc.json';
const TOC_ENTRIES = [TOC_PB, TOC_JSON];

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

/**
 * Reads and parses the table of contents (`toc.pb` or `toc.json`) of an .apks archive
 * or of an unpacked .apks directory, as bundletool does.
 *
 * @throws {InvalidApksError} If the table of contents is missing, ambiguous or malformed
 */
export async function readToc(apksPath: string): Promise<BuildApksResult> {
  return (await isDirectory(apksPath)) ? await readTocFromDir(apksPath) : await readTocFromArchive(apksPath);
}

/** Whether the path points to an unpacked .apks directory. */
export async function isDirectory(apksPath: string): Promise<boolean> {
  try {
    return (await fs.stat(apksPath)).isDirectory();
  } catch {
    return false;
  }
}

async function readTocFromDir(dir: string): Promise<BuildApksResult> {
  const [hasPb, hasJson] = await Promise.all(TOC_ENTRIES.map((name) => fs.exists(path.join(dir, name))));
  const entry = pickTocEntry(dir, hasPb, hasJson);
  return parseToc(dir, entry, await fs.readFile(path.join(dir, entry)));
}

async function readTocFromArchive(apksPath: string): Promise<BuildApksResult> {
  const tmpRoot = await tempDir.openDir();
  try {
    const found = new Set<string>();
    await zip.readEntries(apksPath, async ({entry, extractEntryTo}) => {
      if (TOC_ENTRIES.includes(entry.fileName)) {
        await extractEntryTo(tmpRoot);
        found.add(entry.fileName);
      }
      return found.size < TOC_ENTRIES.length;
    });
    const entry = pickTocEntry(apksPath, found.has(TOC_PB), found.has(TOC_JSON));
    return parseToc(apksPath, entry, await fs.readFile(path.join(tmpRoot, entry)));
  } finally {
    await fs.rimraf(tmpRoot);
  }
}

function pickTocEntry(apksPath: string, hasPb: boolean, hasJson: boolean): string {
  if (hasPb && hasJson) {
    throw new InvalidApksError(`'${apksPath}' cannot have both ${TOC_PB} and ${TOC_JSON} at the same time.`);
  }
  if (!hasPb && !hasJson) {
    throw new InvalidApksError(`${TOC_PB} cannot be found in '${apksPath}'. Is it a valid .apks archive?`);
  }
  return hasPb ? TOC_PB : TOC_JSON;
}

function parseToc(apksPath: string, entry: string, content: Uint8Array): BuildApksResult {
  try {
    return entry === TOC_JSON
      ? fromJsonString(BuildApksResultSchema, Buffer.from(content).toString('utf8'), {ignoreUnknownFields: true})
      : fromBinary(BuildApksResultSchema, content);
  } catch (e) {
    throw new InvalidApksError(`Cannot parse ${entry} of '${apksPath}': ${(e as Error).message}`, {cause: e});
  }
}
