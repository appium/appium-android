import assert from 'node:assert/strict';
import {chmod, copyFile, mkdtemp, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {ApkSim, ApkSimCommandError} from '../../lib/index.js';

async function assertStopped(pid: number) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  for (let i = 0; i < 40; i++) {
    try {
      process.kill(pid, 0);
    } catch (err) {
      assert.equal((err as NodeJS.ErrnoException).code, 'ESRCH');
      return;
    }
    await delay(25);
  }
  assert.fail(`Child ${pid} is still running`);
}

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
    const output = Promise.withResolvers<string>();
    const run = await sim.startInstrumentation({
      component,
      extras: {key: value},
      window: true,
      timeoutSeconds: 42,
      onStdoutLine: output.resolve,
    });
    t.after(() => run.stop());
    assert.deepEqual(JSON.parse(await output.promise), [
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

  it('delivers the first and final lines of both streams before exited resolves', async function () {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const run = await sim.startInstrumentation({
      component: 'org.example/.Fast',
      onStdoutLine: (line) => stdout.push(line),
      onStderrLine: (line) => stderr.push(line),
    });
    assert.deepEqual(await run.exited, {code: 0, signal: null});
    assert.deepEqual(stdout, ['INSTRUMENTATION_STATUS_CODE: 1', 'last line']);
    assert.deepEqual(stderr, ['diagnostic']);
  });

  it('stops a child that ignores SIGTERM after its launcher exits', async function (t) {
    const output = Promise.withResolvers<string>();
    const run = await sim.startInstrumentation({component: 'org.example/.Child', onStdoutLine: output.resolve});
    t.after(() => run.stop());
    const child = Number(await output.promise);
    await Promise.all([run.stop(), run.stop()]);
    assert.deepEqual(await run.exited, {code: null, signal: 'SIGTERM'});
    await assertStopped(child);
  });

  it('also stops a timed-out short command and its children', async function () {
    const short = await ApkSim.create({instance: sim.instance, androidCli: sim.androidCli, execTimeout: 1000});
    let child = 0;
    await assert.rejects(short.listPackages(), (err) => {
      assert.ok(err instanceof ApkSimCommandError);
      assert.equal(err.command, 'list');
      assert.equal(err.exitCode, null);
      assert.match(err.message, /Timed out after 1000 ms/);
      child = Number((err.cause as {stdout: string}).stdout);
      return true;
    });
    await assertStopped(child);
  });
});
