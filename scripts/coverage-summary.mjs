#!/usr/bin/env node
/* eslint-disable no-console */
import {access, appendFile, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

/** Location of a package's LCOV report, relative to the package directory. */
export const LCOV_RELATIVE_PATH = join('coverage', 'lcov.info');

// `mock.module()` facades of compiled `build/` files are reported next to the real `lib/` sources
// and would be counted a second time as mostly uncovered files.
const BUILD_OUTPUT_PATH = /(^|[\\/])build[\\/]/;

/**
 * Parse LCOV content produced by `node --experimental-test-coverage --test-reporter=lcov`.
 * Records for compiled `build/` files are skipped so each source file is counted once.
 *
 * @param {string} content
 * @returns {{lines: {covered: number, total: number}, branches: {covered: number, total: number}, functions: {covered: number, total: number}}}
 */
export function parseLcov(content) {
  const totals = {
    lines: {covered: 0, total: 0},
    branches: {covered: 0, total: 0},
    functions: {covered: 0, total: 0},
  };

  let skipRecord = false;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('SF:')) {
      skipRecord = BUILD_OUTPUT_PATH.test(line.slice(3));
    } else if (line === 'end_of_record') {
      skipRecord = false;
    } else if (skipRecord) {
      continue;
    } else if (line.startsWith('LF:')) {
      totals.lines.total += Number.parseInt(line.slice(3), 10) || 0;
    } else if (line.startsWith('LH:')) {
      totals.lines.covered += Number.parseInt(line.slice(3), 10) || 0;
    } else if (line.startsWith('BRF:')) {
      totals.branches.total += Number.parseInt(line.slice(4), 10) || 0;
    } else if (line.startsWith('BRH:')) {
      totals.branches.covered += Number.parseInt(line.slice(4), 10) || 0;
    } else if (line.startsWith('FNF:')) {
      totals.functions.total += Number.parseInt(line.slice(4), 10) || 0;
    } else if (line.startsWith('FNH:')) {
      totals.functions.covered += Number.parseInt(line.slice(4), 10) || 0;
    }
  }

  return totals;
}

/**
 * Parse top-level `<report>` summary `<counter>` elements from a JaCoCo XML report.
 * Nested `<package>` blocks are stripped first so counters are never double-counted.
 *
 * @param {string} content
 * @returns {{lines: {covered: number, total: number}, branches: {covered: number, total: number}, methods: {covered: number, total: number}, instructions: {covered: number, total: number}}}
 */
export function parseJacocoXml(content) {
  const topLevel = content.replace(/<package\b[\s\S]*?<\/package>/g, '');
  const counters = {
    lines: {covered: 0, total: 0},
    branches: {covered: 0, total: 0},
    methods: {covered: 0, total: 0},
    instructions: {covered: 0, total: 0},
  };

  const map = {
    LINE: counters.lines,
    BRANCH: counters.branches,
    METHOD: counters.methods,
    INSTRUCTION: counters.instructions,
  };

  const counterPattern = /<counter\s+type="([A-Z]+)"\s+missed="(\d+)"\s+covered="(\d+)"\s*\/>/g;
  for (const match of topLevel.matchAll(counterPattern)) {
    const target = map[match[1]];
    if (!target) {
      continue;
    }
    const missed = Number.parseInt(match[2], 10);
    const covered = Number.parseInt(match[3], 10);
    target.covered = covered;
    target.total = missed + covered;
  }

  return counters;
}

/**
 * Format a `{covered, total}` coverage counter as `XX.XX% (covered/total)` or `n/a`.
 *
 * @param {{covered: number, total: number}} metric
 * @returns {string}
 */
export function formatMetric({covered, total}) {
  if (total <= 0) {
    return 'n/a';
  }
  return `${((covered / total) * 100).toFixed(2)}% (${covered}/${total})`;
}

/**
 * Render a Markdown table for one or more TypeScript package coverage summaries.
 *
 * @param {Array<{name: string, lines: {covered: number, total: number}, branches: {covered: number, total: number}, functions: {covered: number, total: number}}>} entries
 * @param {string} [heading]
 * @returns {string}
 */
export function formatTsCoverageMarkdown(entries, heading = '### TypeScript Unit Test Coverage') {
  const rows = [heading, '', '| Package | Lines | Branches | Functions |', '| --- | ---: | ---: | ---: |'];

  const total = {
    lines: {covered: 0, total: 0},
    branches: {covered: 0, total: 0},
    functions: {covered: 0, total: 0},
  };

  for (const entry of entries) {
    rows.push(
      `| \`${entry.name}\` | ${formatMetric(entry.lines)} | ${formatMetric(entry.branches)} | ${formatMetric(entry.functions)} |`,
    );
    total.lines.covered += entry.lines.covered;
    total.lines.total += entry.lines.total;
    total.branches.covered += entry.branches.covered;
    total.branches.total += entry.branches.total;
    total.functions.covered += entry.functions.covered;
    total.functions.total += entry.functions.total;
  }

  if (entries.length > 1) {
    rows.push(
      `| **Total** | **${formatMetric(total.lines)}** | **${formatMetric(total.branches)}** | **${formatMetric(total.functions)}** |`,
    );
  }

  rows.push('', '_Only modules loaded by the tests are measured; a `lib` file that nothing imports is not listed._');

  return `${rows.join('\n')}\n`;
}

/**
 * Read each package's LCOV report, then print and publish one TypeScript coverage summary.
 *
 * @param {Array<{dir: string, name: string}>} packages
 * @param {string} heading
 */
export async function reportTsCoverage(packages, heading) {
  const entries = [];
  for (const pkg of packages) {
    const lcovPath = join(pkg.dir, LCOV_RELATIVE_PATH);
    try {
      await access(lcovPath);
    } catch {
      continue;
    }
    entries.push({name: pkg.name, ...parseLcov(await readFile(lcovPath, 'utf8'))});
  }
  if (entries.length === 0) {
    return;
  }
  const markdown = formatTsCoverageMarkdown(entries, heading);
  console.log(`\n${markdown}`);
  await writeStepSummary(markdown);
}

/**
 * Render a Markdown table for a Java (JaCoCo) coverage summary.
 *
 * @param {{name: string, lines: {covered: number, total: number}, branches: {covered: number, total: number}, methods: {covered: number, total: number}, instructions: {covered: number, total: number}}} entry
 * @param {string} [heading]
 * @returns {string}
 */
export function formatJavaCoverageMarkdown(entry, heading = '### Java Unit Test Coverage (JaCoCo)') {
  return [
    heading,
    '',
    '| Package | Lines | Branches | Methods | Instructions |',
    '| --- | ---: | ---: | ---: | ---: |',
    `| \`${entry.name}\` | ${formatMetric(entry.lines)} | ${formatMetric(entry.branches)} | ${formatMetric(entry.methods)} | ${formatMetric(entry.instructions)} |`,
    '',
  ].join('\n');
}

/**
 * Append Markdown content to GitHub Actions step summary when `GITHUB_STEP_SUMMARY` is set.
 *
 * @param {string} markdown
 * @param {string} [summaryPath]
 */
export async function writeStepSummary(markdown, summaryPath = process.env.GITHUB_STEP_SUMMARY) {
  if (!summaryPath) {
    return;
  }
  await appendFile(summaryPath, `${markdown}\n`, 'utf8');
}

async function runCli(argv) {
  const jacocoIndex = argv.indexOf('--jacoco');
  if (jacocoIndex === -1 || !argv[jacocoIndex + 1]) {
    throw new Error('Usage: node scripts/coverage-summary.mjs --jacoco <report.xml> [--name <package>]');
  }
  const reportPath = argv[jacocoIndex + 1];
  const nameIndex = argv.indexOf('--name');
  const name = nameIndex !== -1 && argv[nameIndex + 1] ? argv[nameIndex + 1] : 'java';

  const xml = await readFile(reportPath, 'utf8');
  const metrics = parseJacocoXml(xml);
  const markdown = formatJavaCoverageMarkdown({name, ...metrics});
  console.log(`\n${markdown}`);
  await writeStepSummary(markdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli(process.argv.slice(2));
}
