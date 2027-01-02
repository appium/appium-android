#!/usr/bin/env node
// Runs a workspace package's unit tests under Node's built-in coverage collector,
// streaming human-readable spec output to stdout and writing LCOV data to coverage/lcov.info.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, rm} from 'node:fs/promises';
import {dirname, join} from 'node:path';

import {LCOV_RELATIVE_PATH} from './coverage-summary.mjs';

const lcovPath = join(process.cwd(), LCOV_RELATIVE_PATH);

await mkdir(dirname(lcovPath), {recursive: true});
await rm(lcovPath, {force: true});

const nodeArgs = [
  '--enable-source-maps',
  '--experimental-test-coverage',
  '--test-coverage-include=lib/**/*.ts',
  '--test-coverage-include=build/lib/**/*.js',
  '--test-reporter=spec',
  '--test-reporter-destination=stdout',
  '--test-reporter=lcov',
  `--test-reporter-destination=${lcovPath}`,
  '--test',
  ...process.argv.slice(2),
];

const child = spawn(process.execPath, nodeArgs, {stdio: 'inherit'});
const [code] = await once(child, 'close');
process.exitCode = code ?? 1;
