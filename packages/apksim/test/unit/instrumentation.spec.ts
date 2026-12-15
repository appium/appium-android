import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chmod, copyFile, mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';

import {ApkSim} from '../../lib/index.js';

describe('instrumentation', {skip: !ApkSim.isSupportedPlatform()}, function () {
  let dir: string;
  let sim: ApkSim;

  before(async function () {
    dir = await mkdtemp(path.join(os.tmpdir(), 'apksim cli-'));
    const androidCli = path.join(dir, 'android');
    await copyFile(new URL('../../../test/fixtures/android.cjs', import.meta.url), androidCli);
    await chmod(androidCli, 0o755);
    sim = await ApkSim.create({androidCli, instance: 'demo'});
  });

  after(async function () {
    if (dir) {
      await rm(dir, {recursive: true, force: true});
    }
  });

  it('passes arguments literally, including spaces, and stops only its own invocation', async function (t) {
    const component = 'org.example/.Test';
    const other = await sim.startInstrumentation({component});
    t.after(() => other.stop());
    const value = 'a b; $HOME & "quoted"';
    const run = await sim.startInstrumentation({component, extras: {key: value}, window: true, timeoutSeconds: 42});
    t.after(() => run.stop());
    const [line] = await once(run.process, 'line-stdout', {signal: AbortSignal.timeout(10_000)});
    assert.deepEqual(JSON.parse(line), [
      '--no-metrics',
      'apksim',
      '--',
      'am',
      '--instance',
      'demo',
      'instrument',
      '-w',
      '-r',
      '--window',
      '--timeout',
      '42',
      '-e',
      'key',
      value,
      component,
    ]);
    await Promise.all([run.stop(), run.stop()]);
    assert.deepEqual(await run.exited, {code: null, signal: 'SIGTERM'});
    assert.ok(other.process.isRunning);
  });

  it('reports a nonzero exit and allows stop after exit', async function () {
    const run = await sim.startInstrumentation({component: 'org.example/.Fail'});
    assert.deepEqual(await run.exited, {code: 3, signal: null});
    await run.stop();
  });
});
