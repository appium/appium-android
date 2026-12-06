// Dev-time only: vendors bundletool protos at a pinned tag and regenerates TS.
// Usage: npm run gen:protos
import {execFile} from 'node:child_process';
import {copyFile, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const run = promisify(execFile);

const TAG = '1.18.3';
const PROTOS = ['commands', 'config', 'device_targeting_config', 'devices', 'targeting'];
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO_ROOT = path.resolve(PACKAGE_ROOT, '..', '..');
const PROTO_DIR = path.join(PACKAGE_ROOT, 'proto', 'bundletool');
const OUT_DIR = path.join(PACKAGE_ROOT, 'lib', 'apks', 'proto');

const bin = (name) => path.join(REPO_ROOT, 'node_modules', '.bin', name);

/**
 * Downloads the bundletool sources of the pinned tag and extracts them.
 *
 * @param {string} dstDir
 */
async function fetchSources(dstDir) {
  const url = `https://github.com/google/bundletool/archive/refs/tags/${TAG}.tar.gz`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Cannot download ${url}: ${response.status} ${response.statusText}`);
  }
  const archive = path.join(dstDir, 'sources.tar.gz');
  await writeFile(archive, Buffer.from(await response.arrayBuffer()));
  await run('tar', ['-xzf', archive, '--strip-components=1', '-C', dstDir]);
}

/**
 * Copies the needed protos (and the license) from the sources into the package.
 *
 * @param {string} sourcesDir
 */
async function vendorProtos(sourcesDir) {
  await rm(PROTO_DIR, {recursive: true, force: true});
  await mkdir(PROTO_DIR, {recursive: true});
  await Promise.all([
    ...PROTOS.map((name) =>
      copyFile(path.join(sourcesDir, 'src', 'main', 'proto', `${name}.proto`), path.join(PROTO_DIR, `${name}.proto`)),
    ),
    copyFile(path.join(sourcesDir, 'LICENSE'), path.join(PROTO_DIR, 'LICENSE')),
    writeFile(path.join(PROTO_DIR, 'VERSION'), `${TAG}\n`),
  ]);
}

/** Generates the TypeScript code and formats it according to the repo rules. */
async function generateTypeScript() {
  await rm(OUT_DIR, {recursive: true, force: true});
  const template = JSON.stringify({
    version: 'v2',
    plugins: [{local: bin('protoc-gen-es'), out: OUT_DIR, opt: ['target=ts', 'import_extension=js']}],
  });
  await run(bin('buf'), ['generate', '--template', template, PROTO_DIR], {cwd: PACKAGE_ROOT});
  await run(bin('oxfmt'), ['-c', path.join(REPO_ROOT, 'oxfmt.config.mjs'), OUT_DIR]);
}

async function main() {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'bundletool-'));
  try {
    await fetchSources(tmpDir);
    await vendorProtos(tmpDir);
  } finally {
    await rm(tmpDir, {recursive: true, force: true});
  }
  await generateTypeScript();
  process.stdout.write(`Generated into ${OUT_DIR}\n`);
}

await main();
