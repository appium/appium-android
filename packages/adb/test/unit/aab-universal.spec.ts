import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';

import {fs, tempDir, zip} from '@appium/support';
import {exec} from 'teen_process';

import {buildUniversalApk} from '../../lib/aab/universal.js';
import {MODULE_ROOT} from '../constants.js';

const FIXTURES_DIR = path.join(MODULE_ROOT, 'test', 'fixtures', 'aab');

interface OracleEntry {
  name: string;
  method: number;
  size: number;
  compressedSize: number;
  crc: number;
}
interface Oracle {
  aapt2: string;
  fixtures: Record<string, OracleEntry[]>;
}

/** The native libraries alignment the fixtures are built with: 16 KiB since bundletool 1.17.0, 4 KiB before. */
const NATIVE_LIB_ALIGNMENT: Record<string, number> = {
  'watch-face-fused-runtime-latest': 16384,
  'install-time-modules-latest': 16384,
};

/** The entries that aapt2 re-encodes, so their bytes depend on the aapt2 version. */
const isConverted = (name: string) =>
  name === 'AndroidManifest.xml' || name === 'resources.arsc' || /^res\/.*\.xml$/.test(name);

/**
 * Resources are only compressed if they gain 10%. The compressed size depends on the zlib build,
 * so the entries that are very close to the limit may be stored in one environment and deflated in another.
 */
const isBorderline = (e: OracleEntry) =>
  e.name.startsWith('res/') &&
  e.method === 8 &&
  Math.abs(e.size - (e.compressedSize + Math.floor(e.compressedSize / 10))) <= 32;

function findAapt2(): string | undefined {
  if (process.env.AAPT2) {
    return process.env.AAPT2;
  }
  const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdkRoot) {
    return undefined;
  }
  try {
    const versions = readdirSync(path.join(sdkRoot, 'build-tools')).sort((a, b) =>
      a.localeCompare(b, undefined, {numeric: true}),
    );
    const latest = versions.at(-1);
    return latest
      ? path.join(sdkRoot, 'build-tools', latest, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2')
      : undefined;
  } catch {
    return undefined;
  }
}

interface ApkEntry extends OracleEntry {
  dataOffset: number;
}

async function readEntries(apk: string): Promise<ApkEntry[]> {
  const content = await readFile(apk);
  const entries: ApkEntry[] = [];
  await zip.readEntries(apk, ({entry}) => {
    const header = entry.relativeOffsetOfLocalHeader;
    entries.push({
      dataOffset: header + 30 + content.readUInt16LE(header + 26) + content.readUInt16LE(header + 28),
      name: entry.fileName,
      method: entry.compressionMethod,
      size: entry.uncompressedSize,
      compressedSize: entry.compressedSize,
      crc: entry.crc32,
    });
  });
  return entries;
}

const oracle: Oracle = JSON.parse(readFileSync(path.join(FIXTURES_DIR, 'oracle.json'), 'utf8'));
const aapt2Path = findAapt2();
const skip = aapt2Path && (await fs.exists(aapt2Path)) ? false : 'aapt2 is not available';

describe('buildUniversalApk', {skip}, function () {
  let tmpRoot: string;
  let sameAapt2: boolean;

  before(async function () {
    tmpRoot = await tempDir.openDir();
    const {stdout, stderr} = await exec(aapt2Path as string, ['version']);
    sameAapt2 = (stdout || stderr).trim() === oracle.aapt2;
  });

  after(async function () {
    await fs.rimraf(tmpRoot);
  });

  for (const [name, expected] of Object.entries(oracle.fixtures)) {
    it(`matches bundletool for '${name}'`, async function () {
      const apk = path.join(tmpRoot, `${name}.apk`);
      await buildUniversalApk(path.join(FIXTURES_DIR, `${name}.aab`), apk, {aapt2Path: aapt2Path as string});
      const actual = await readEntries(apk);

      assert.deepEqual(
        actual.map((e) => e.name),
        expected.map((e) => e.name),
        'entry names and order',
      );
      // All the differences are reported at once
      const problems: string[] = [];
      for (const [i, exp] of expected.entries()) {
        const act = actual[i];
        if (!isBorderline(exp) && !isBorderline(act) && act.method !== exp.method) {
          problems.push(`${exp.name}: compression method ${act.method}, expected ${exp.method}`);
        }
        // The compressed size is not compared, since it depends on the zlib build
        if ((!isConverted(exp.name) || sameAapt2) && (act.size !== exp.size || act.crc !== exp.crc)) {
          problems.push(`${exp.name}: size ${act.size} and crc ${act.crc}, expected ${exp.size} and ${exp.crc}`);
        }
      }
      // The stored entries are aligned like bundletool does it
      const nativeAlignment = NATIVE_LIB_ALIGNMENT[name] ?? 4096;
      for (const e of actual.filter((x) => x.method === 0)) {
        const alignment = e.name.endsWith('.so') ? nativeAlignment : 4;
        if (e.dataOffset % alignment) {
          problems.push(`${e.name}: data offset ${e.dataOffset} is not aligned to ${alignment}`);
        }
      }
      assert.deepEqual(problems, []);
    });
  }
});
