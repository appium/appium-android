import assert from 'node:assert/strict';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';

import {fs, tempDir} from '@appium/support';

import {ApkSim, ApkSimCommandError} from '../../lib/index.js';

function assertStopped(pid: number) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  assert.throws(() => process.kill(pid, 0), {code: 'ESRCH'});
}

describe('simulator processes', {skip: !ApkSim.isSupportedPlatform()}, function () {
  let dir: string;
  let sim: ApkSim;

  async function startWithChild(component: string) {
    const output = Promise.withResolvers<string>();
    const run = await sim.startInstrumentation({component, onStdoutLine: output.resolve});
    const pid = Number(await output.promise);
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    return {run, pid};
  }

  before(async function () {
    dir = await tempDir.openDir();
    const androidCli = path.join(dir, 'android cli.mjs');
    await fs.copyFile(path.resolve(import.meta.dirname, '../../../test/fixtures/android.mjs'), androidCli);
    await fs.chmod(androidCli, 0o755);
    const original = process.env.ANDROID_CLI_APKSIM;
    sim = await ApkSim.create({androidCli, instance: 'demo'});
    assert.equal(process.env.ANDROID_CLI_APKSIM, original);
  });

  after(async function () {
    if (dir) {
      await fs.rimraf(dir);
    }
  });

  for (const target of ['APK', 'package']) {
    it(`launches a headless ${target} and stops it`, async function (t) {
      const app = path.join(dir, 'demo app.apk');
      await fs.writeFile(app, '');
      const output = Promise.withResolvers<string>();
      const run = await sim.startApp({
        ...(target === 'APK' ? {app} : {appPackage: 'org.example'}),
        appActivity: '.Main$Nested',
        profile: 'tablet',
        timeoutSeconds: 30,
        onStdoutLine: output.resolve,
      });
      t.after(() => run.stop());
      assert.deepEqual(JSON.parse(await output.promise), [
        '--no-metrics',
        'apksim',
        '--',
        ...(target === 'APK' ? [app] : ['run', 'org.example']),
        '--instance',
        'demo',
        '--activity',
        '.Main$Nested',
        '--profile',
        'tablet',
        '--headless',
        '--timeout',
        '30',
      ]);
      await run.stop();
      assert.equal(run.process.isRunning, false);
    });
  }

  it('launches a windowed app without --headless', async function (t) {
    const output = Promise.withResolvers<string>();
    const run = await sim.startApp({
      appPackage: 'org.example',
      window: true,
      onStdoutLine: output.resolve,
    });
    t.after(() => run.stop());
    assert.deepEqual(JSON.parse(await output.promise), [
      '--no-metrics',
      'apksim',
      '--',
      'run',
      'org.example',
      '--instance',
      'demo',
      '--window',
    ]);
  });

  for (const method of ['startApp', 'startInstrumentation'] as const) {
    it(`scopes environment overrides to the ${method} process`, async function (t) {
      const output = Promise.withResolvers<string>();
      const original = process.env.APKSIM_FIXTURE_VALUE;
      const options = {
        env: {APKSIM_FIXTURE_VALUE: 'child', ANDROID_CLI_APKSIM: '0'},
        onStdoutLine: output.resolve,
      };
      const run =
        method === 'startApp'
          ? await sim.startApp({appPackage: 'org.example.env', ...options})
          : await sim.startInstrumentation({component: 'org.example/.Env', ...options});
      t.after(() => run.stop());
      assert.equal(await output.promise, 'child');
      assert.equal(process.env.APKSIM_FIXTURE_VALUE, original);
    });
  }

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
    const {pid} = run.process;
    assert.ok(pid > 1);
    assert.equal(run.process.isRunning, true);
    assert.equal('stop' in run.process, false);
    assert.equal('detachProcess' in run.process, false);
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
    assert.deepEqual(run.process, {pid, isRunning: false});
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
      onStdoutLine(line) {
        stdout.push(line);
      },
      onStderrLine(line) {
        stderr.push(line);
      },
    });
    assert.deepEqual(await run.exited, {code: 0, signal: null});
    assert.deepEqual(stdout, ['INSTRUMENTATION_STATUS_CODE: 1', 'last line']);
    assert.deepEqual(stderr, ['diagnostic']);
  });

  it('logs handler errors and keeps delivering lines', async function (t) {
    const warn = t.mock.method(sim.log, 'warn', () => {});
    const lines: string[] = [];
    const run = await sim.startInstrumentation({
      component: 'org.example/.Fast',
      onStdoutLine(line) {
        lines.push(line);
        if (lines.length === 1) {
          throw new Error('bad stdout line');
        }
      },
      async onStderrLine() {
        await Promise.resolve();
        // A rejected promise can carry a value without a toString method.
        throw Object.create(null);
      },
    });
    assert.deepEqual(await run.exited, {code: 0, signal: null});
    assert.deepEqual(lines, ['INSTRUMENTATION_STATUS_CODE: 1', 'last line']);
    assert.equal(warn.mock.callCount(), 2);
  });

  it('stops a child that ignores SIGTERM after its launcher exits', async function (t) {
    const {run, pid} = await startWithChild('org.example/.Child');
    t.after(() => run.stop());
    await Promise.all([run.stop(), run.stop()]);
    assert.deepEqual(await run.exited, {code: null, signal: 'SIGTERM'});
    assertStopped(pid);
  });

  it('cleans up a surviving VM even if the launcher already exited normally', async function () {
    const {run, pid} = await startWithChild('org.example/.Orphan');
    assert.deepEqual(await run.exited, {code: 0, signal: null});
    await run.stop();
    assertStopped(pid);
  });

  it('bounds pipe draining without signaling a different group', {timeout: 5000}, async function () {
    const {run, pid} = await startWithChild('org.example/.Pipes');
    try {
      assert.deepEqual(await run.exited, {code: 0, signal: null});
      await run.stop();
      assert.ok(process.kill(pid, 0));
    } finally {
      process.kill(pid, 'SIGTERM');
    }
  });

  it('waits for surviving children before returning a successful command result', async function () {
    const pid = Number(await sim.exec(['orphan']));
    assertStopped(pid);
  });

  it('stops a short command that exceeds the output limit', async function () {
    await assert.rejects(sim.exec(['overflow']), {
      name: 'ApkSimCommandError',
      command: 'overflow',
      message: /Output exceeded/,
      exitCode: null,
    });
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
    assertStopped(child);
  });
});
