#!/usr/bin/env node
/* eslint-disable no-console */
// Runs unit tests for every package on a push to main, or on a pull request only for those
// discover-affected-packages.mjs selected (self changed, or a direct in-monorepo dependency changed).
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {glob, readFile} from 'node:fs/promises';
import {dirname} from 'node:path';

import {reportTsCoverage} from './coverage-summary.mjs';

async function listPackages() {
  const files = await Array.fromAsync(glob('packages/*/package.json'));
  return Promise.all(
    files.toSorted().map(async (file) => {
      const {name, scripts = {}} = JSON.parse(await readFile(file, 'utf8'));
      return {dir: dirname(file), name, scripts};
    }),
  );
}

// The quoted spec glob(s) a `test` or `test:coverage` script runs, e.g. "./build/test/unit/**/*.spec.js"
function specGlobs(script) {
  return (script.match(/"[^"]+"/g) ?? []).join(' ');
}

async function runNpm(scriptName, pkgs) {
  // Without `--workspace`, npm would run the root script of the same name.
  if (pkgs.length === 0) {
    return 0;
  }
  const args = ['run', scriptName, ...pkgs.map((pkg) => `--workspace=${pkg.name}`)];
  // Windows can't spawn `npm` (a .cmd file), so run npm's own script when it names one
  const npmCli = process.env.npm_execpath;
  const child = npmCli
    ? spawn(process.execPath, [npmCli, ...args], {stdio: 'inherit'})
    : spawn('npm', args, {stdio: 'inherit'});
  const [code] = await once(child, 'close');
  return code ?? 1;
}

const {COVERAGE, EVENT_NAME, UNIT_PACKAGES} = process.env;
const withCoverage = process.argv.includes('--coverage') || COVERAGE === 'true' || COVERAGE === '1';
const selected = EVENT_NAME === 'pull_request' ? new Set(JSON.parse(UNIT_PACKAGES || '[]')) : null;
const packages = (await listPackages()).filter((pkg) => selected?.has(pkg.name) ?? true);

// Without `--workspace`, npm would run the root `test` script.
if (packages.length === 0) {
  console.log('No unit-test-relevant package changes detected; skipping.');
} else if (!withCoverage) {
  console.log(`Running test for: ${packages.map((pkg) => pkg.name).join(', ')}`);
  process.exitCode = await runNpm(
    'test',
    packages.filter((pkg) => pkg.scripts.test),
  );
} else {
  // `test:coverage` repeats the flags of `test`, so fail when their spec globs drift apart
  const drifted = packages.filter(
    (pkg) =>
      pkg.scripts['test:coverage'] && specGlobs(pkg.scripts['test:coverage']) !== specGlobs(pkg.scripts.test ?? ''),
  );
  if (drifted.length > 0) {
    console.error(`test and test:coverage run different spec globs in: ${drifted.map((pkg) => pkg.name).join(', ')}`);
    process.exitCode = 1;
  } else {
    const covered = packages.filter((pkg) => pkg.scripts['test:coverage']);
    const uncovered = packages.filter((pkg) => !pkg.scripts['test:coverage'] && pkg.scripts.test);
    let code = 0;
    if (covered.length > 0) {
      console.log(`Running test:coverage for: ${covered.map((pkg) => pkg.name).join(', ')}`);
      code = await runNpm('test:coverage', covered);
    }
    if (uncovered.length > 0) {
      console.warn(
        `No test:coverage script, running test without coverage for: ${uncovered.map((pkg) => pkg.name).join(', ')}`,
      );
      code ||= await runNpm('test', uncovered);
    }
    process.exitCode = code;
    if (code === 0) {
      await reportTsCoverage(covered, `### TypeScript Unit Test Coverage (Node ${process.version})`);
    }
  }
}
