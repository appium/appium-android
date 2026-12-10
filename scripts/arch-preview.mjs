#!/usr/bin/env node
/* eslint-disable no-console */
// Opens the architecture diagrams of a package: `npm run arch:preview -- <name>` (default: driver-lib).
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';

const name = process.argv[2] ?? 'driver-lib';
// Run LikeC4's JS bin with node: spawning the `likec4` shim fails on Windows (`likec4.cmd`)
const pkgPath = createRequire(import.meta.url).resolve('likec4/package.json');
const {bin} = JSON.parse(readFileSync(pkgPath, 'utf8'));
const {status, error} = spawnSync(
  process.execPath,
  [join(dirname(pkgPath), bin.likec4), 'start', `packages/${name}/architecture`],
  {
    stdio: 'inherit',
  },
);
if (error) {
  console.error(error.message);
}
process.exit(status ?? 1);
