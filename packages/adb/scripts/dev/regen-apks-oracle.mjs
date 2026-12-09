// Dev-time only (needs Java): regenerates test/fixtures/apks/oracle.json from bundletool `extract-apks`.
// Usage: npm run build && BUNDLETOOL_JAR=/path/to/bundletool-all-1.18.3.jar npm run regen:apks-oracle
import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {zip} from '@appium/support';
import {fromBinary, toBinary, toJson} from '@bufbuild/protobuf';

import {BuildApksResultSchema} from '../../build/lib/apks/proto/commands_pb.js';
import {DeviceSpecSchema} from '../../build/lib/apks/proto/devices_pb.js';
import {SYNTHETIC_TOCS, listTocApks, makeSpec, specMatrix} from '../../build/test/support/synthetic-apks.js';

const run = promisify(execFile);

const BUNDLETOOL_VERSION = '1.18.3';
const CONCURRENCY = 6;
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURES_DIR = path.join(PACKAGE_ROOT, 'test', 'fixtures', 'apks');

/**
 * Collects the tocs to test: synthetic ones plus a real bundletool-generated one (only its proto is committed).
 *
 * @returns {Promise<Record<string, import('@bufbuild/protobuf').MessageShape<typeof BuildApksResultSchema>>>}
 */
async function loadTocs() {
  const tocs = Object.fromEntries(Object.entries(SYNTHETIC_TOCS).map(([name, build]) => [name, build()]));
  tocs.apidemos = fromBinary(BuildApksResultSchema, await readFile(path.join(FIXTURES_DIR, 'apidemos-toc.pb')));
  return tocs;
}

/**
 * Writes an .apks archive that has the toc and empty files for all the listed APKs.
 *
 * @param {string} tmpDir
 * @param {string} name
 * @param {object} toc
 * @returns {Promise<string>} Path to the archive
 */
async function writeApks(tmpDir, name, toc) {
  const dir = path.join(tmpDir, `${name}-content`);
  await mkdir(path.join(dir, 'splits'), {recursive: true});
  await writeFile(path.join(dir, 'toc.pb'), toBinary(BuildApksResultSchema, toc));
  for (const apkPath of listTocApks(toc)) {
    await mkdir(path.join(dir, path.dirname(apkPath)), {recursive: true});
    await writeFile(path.join(dir, apkPath), '');
  }
  const file = path.join(tmpDir, `${name}.apks`);
  await writeFile(file, await zip.toInMemoryZip(dir, {level: 0}));
  return file;
}

/**
 * Runs `bundletool extract-apks` for the given job.
 *
 * @param {string} jar
 * @param {string} tmpDir
 * @param {{fixture: string, apks: string, specName: string, init: object}} job
 * @returns {Promise<{apks: string[]} | {error: string}>}
 */
async function extractApks(jar, tmpDir, {fixture, apks, specName, init}) {
  const specFile = path.join(tmpDir, `${fixture}-${specName}.json`);
  const outDir = path.join(tmpDir, `${fixture}-${specName}-out`);
  await writeFile(specFile, JSON.stringify(toJson(DeviceSpecSchema, makeSpec(init))));
  try {
    await run('java', [
      '-jar',
      jar,
      'extract-apks',
      `--apks=${apks}`,
      `--device-spec=${specFile}`,
      `--output-dir=${outDir}`,
    ]);
    return {apks: (await readdir(outDir)).sort()};
  } catch (e) {
    const text = `${e.stderr || e.message}`;
    return {error: (text.match(/Exception: (.*)|ERROR: (.*)/)?.[0] ?? text).split('\n')[0].slice(0, 300)};
  }
}

/**
 * Runs the jobs using a fixed number of parallel workers.
 *
 * @template T
 * @param {T[]} jobs
 * @param {(job: T) => Promise<void>} handler
 */
async function runPool(jobs, handler) {
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      await handler(jobs[next++]);
    }
  };
  await Promise.all(Array.from({length: CONCURRENCY}, worker));
}

/**
 * @param {Record<string, Record<string, object>>} fixtures
 * @returns {Record<string, Record<string, object>>} The same data with stable key order
 */
function sortKeys(fixtures) {
  return Object.fromEntries(
    Object.keys(fixtures)
      .sort()
      .map((fixture) => [
        fixture,
        Object.fromEntries(Object.entries(fixtures[fixture]).sort(([a], [b]) => a.localeCompare(b))),
      ]),
  );
}

async function main() {
  const jar = process.env.BUNDLETOOL_JAR;
  if (!jar) {
    throw new Error(`BUNDLETOOL_JAR must point to bundletool-all-${BUNDLETOOL_VERSION}.jar`);
  }
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'apks-oracle-'));
  try {
    const specs = specMatrix();
    const jobs = [];
    for (const [fixture, toc] of Object.entries(await loadTocs())) {
      const apks = await writeApks(tmpDir, fixture, toc);
      for (const [specName, init] of Object.entries(specs)) {
        jobs.push({fixture, apks, specName, init});
      }
    }

    const fixtures = {};
    await runPool(jobs, async (job) => {
      const result = await extractApks(jar, tmpDir, job);
      (fixtures[job.fixture] ??= {})[job.specName] = {spec: job.init, ...result};
    });

    const sorted = sortKeys(fixtures);
    await writeFile(
      path.join(FIXTURES_DIR, 'oracle.json'),
      `${JSON.stringify({bundletool: BUNDLETOOL_VERSION, fixtures: sorted}, null, 1)}\n`,
    );
    const errors = jobs.filter(({fixture, specName}) => sorted[fixture][specName].error).length;
    process.stdout.write(`Wrote ${jobs.length} oracle entries (${errors} expected errors)\n`);
  } finally {
    await rm(tmpDir, {recursive: true, force: true});
  }
}

await main();
