// Dev-time only (needs Java + bundletool jar): regenerates test/fixtures/apks/oracle.json,
// the expected `extract-apks` selections of bundletool for the synthetic .apks fixtures.
// Usage: npm run build && BUNDLETOOL_JAR=/path/to/bundletool-all-1.18.3.jar node scripts/regen-apks-oracle.mjs
import {execFile} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {zip} from '@appium/support';
import {fromBinary, toBinary, toJson} from '@bufbuild/protobuf';

import {BuildApksResultSchema} from '../build/lib/apks/proto/commands_pb.js';
import {DeviceSpecSchema} from '../build/lib/apks/proto/devices_pb.js';
import {SYNTHETIC_TOCS, listTocApks, makeSpec, specMatrix} from '../build/test/support/synthetic-apks.js';

const run = promisify(execFile);
const jar = process.env.BUNDLETOOL_JAR;
if (!jar) {
  throw new Error('BUNDLETOOL_JAR must point to bundletool-all-1.18.3.jar');
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = path.join(root, 'test', 'fixtures', 'apks');
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'apks-oracle-'));

const tocs = {};
for (const [name, build] of Object.entries(SYNTHETIC_TOCS)) {
  tocs[name] = build();
}
// A real bundletool-generated toc (apidemos), only the proto is committed
tocs.apidemos = fromBinary(BuildApksResultSchema, await fs.readFile(path.join(fixturesDir, 'apidemos-toc.pb')));

async function writeApks(name, toc) {
  const dir = path.join(tmp, `${name}-content`);
  await fs.mkdir(path.join(dir, 'splits'), {recursive: true});
  await fs.writeFile(path.join(dir, 'toc.pb'), toBinary(BuildApksResultSchema, toc));
  for (const apkPath of listTocApks(toc)) {
    await fs.mkdir(path.join(dir, path.dirname(apkPath)), {recursive: true});
    await fs.writeFile(path.join(dir, apkPath), '');
  }
  const file = path.join(tmp, `${name}.apks`);
  await fs.writeFile(file, await zip.toInMemoryZip(dir, {level: 0}));
  return file;
}

const specs = specMatrix();
const jobs = [];
for (const [fixture, toc] of Object.entries(tocs)) {
  const apks = await writeApks(fixture, toc);
  for (const [specName, init] of Object.entries(specs)) {
    jobs.push({fixture, apks, specName, init});
  }
}

const oracle = {bundletool: '1.18.3', fixtures: {}};
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const {fixture, apks, specName, init} = jobs[next++];
    const specFile = path.join(tmp, `${fixture}-${specName}.json`);
    const outDir = path.join(tmp, `${fixture}-${specName}-out`);
    await fs.writeFile(specFile, JSON.stringify(toJson(DeviceSpecSchema, makeSpec(init))));
    let result;
    try {
      await run('java', [
        '-jar',
        jar,
        'extract-apks',
        `--apks=${apks}`,
        `--device-spec=${specFile}`,
        `--output-dir=${outDir}`,
      ]);
      result = {apks: (await fs.readdir(outDir)).sort()};
    } catch (e) {
      const text = `${e.stderr || e.message}`;
      if (
        process.env.ORACLE_DEBUG &&
        fixture === process.env.ORACLE_DEBUG &&
        init.glExtensions?.length &&
        !text.includes('SDK version')
      ) {
        process.stderr.write(`${text.split('\n').slice(0, 12).join('\n')}\n`);
        process.exit(1);
      }
      result = {error: (text.match(/Exception: (.*)|ERROR: (.*)/)?.[0] ?? text).split('\n')[0].slice(0, 300)};
    }
    (oracle.fixtures[fixture] ??= {})[specName] = {spec: init, ...result};
  }
}
await Promise.all(Array.from({length: 6}, () => worker()));

// stable output order
const sorted = {bundletool: oracle.bundletool, fixtures: {}};
for (const fixture of Object.keys(oracle.fixtures).sort()) {
  sorted.fixtures[fixture] = Object.fromEntries(
    Object.entries(oracle.fixtures[fixture]).sort(([a], [b]) => a.localeCompare(b)),
  );
}
await fs.writeFile(path.join(fixturesDir, 'oracle.json'), JSON.stringify(sorted, null, 1) + '\n');
await fs.rm(tmp, {recursive: true, force: true});
const errors = jobs.filter(({fixture, specName}) => sorted.fixtures[fixture][specName].error).length;
process.stdout.write(`Wrote ${jobs.length} oracle entries (${errors} expected errors)\n`);
