#!/usr/bin/env node
/* eslint-disable no-console */
// Opens the architecture diagrams of a package: `npm run arch:preview -- <name>` (default: driver-lib).
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';

// Run LikeC4's JS bin with node: spawning the `likec4` shim fails on Windows (`likec4.cmd`)
async function resolveLikec4Bin() {
  const pkgPath = createRequire(import.meta.url).resolve('likec4/package.json');
  const {bin} = JSON.parse(await readFile(pkgPath, 'utf8'));
  // `bin` is either a path or a name -> path map
  return join(dirname(pkgPath), typeof bin === 'string' ? bin : bin.likec4);
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, {stdio: 'inherit'});
    proc.on('error', reject);
    proc.on('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

async function main() {
  const name = process.argv[2] ?? 'driver-lib';
  const likec4Bin = await resolveLikec4Bin();
  process.exitCode = await run(process.execPath, [likec4Bin, 'start', `packages/${name}/architecture`]);
}

try {
  await main();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
