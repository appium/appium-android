import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import * as teenProcess from 'teen_process';

const exec = mock.fn(async (_cmd: string, _args: string[], _opts: teenProcess.TeenProcessExecOptions) => ({
  stdout: 'am [--instance X] instrument [-w]',
}));
mock.module('teen_process', {namedExports: {...teenProcess, exec}});

const {ApkSim, default: DefaultApkSim} = await import('../../lib/index.js');
const opts = {instance: 'test-1.0', androidCli: process.execPath};
const prefix = ['--no-metrics', 'apksim', '--'];

describe('ApkSim', function () {
  beforeEach(function () {
    exec.mock.resetCalls();
  });

  afterEach(function () {
    mock.restoreAll();
  });

  it('exports the same class as the default and named export', function () {
    assert.equal(ApkSim, DefaultApkSim);
  });

  it('rejects unsupported hosts before invoking the CLI', async function () {
    mock.method(os, 'platform', () => 'win32');
    await assert.rejects(ApkSim.create(opts), /Unsupported apksim host/);
    assert.equal(exec.mock.callCount(), 0);
  });

  it('checks both operating system and architecture', function () {
    for (const [platform, arch, supported] of [
      ['darwin', 'arm64', true],
      ['darwin', 'x64', false],
      ['linux', 'x64', true],
      ['linux', 'arm64', false],
    ] as const) {
      mock.method(os, 'platform', () => platform);
      mock.method(os, 'arch', () => arch);
      assert.equal(ApkSim.isSupportedPlatform(), supported);
      mock.restoreAll();
    }
  });

  describe('commands', function () {
    beforeEach(function () {
      mock.method(ApkSim, 'isSupportedPlatform', () => true);
    });

    it('rejects invalid instance names and timeouts', async function () {
      for (const instance of ['', '..', '../other', '--help', 'a b', 'a/b']) {
        await assert.rejects(ApkSim.create({...opts, instance}), /Invalid apksim instance/);
      }
      for (const execTimeout of [0, -1, 1.5, NaN, 2 ** 31]) {
        await assert.rejects(ApkSim.create({...opts, execTimeout}), /execTimeout/);
      }
      assert.equal(exec.mock.callCount(), 0);
    });

    it('reports a missing CLI executable', async function () {
      await assert.rejects(
        ApkSim.create({...opts, androidCli: path.join(process.execPath, 'not-an-executable')}),
        /Could not find the Android CLI/,
      );
    });

    it('checks for instrumentation support and sets the flag only on the child', async function () {
      const original = process.env.ANDROID_CLI_APKSIM;
      const sim = await ApkSim.create({...opts, execTimeout: 4567});
      const [cmd, args, options] = exec.mock.calls[0].arguments;
      assert.equal(cmd, sim.androidCli);
      assert.deepEqual(args, [...prefix, 'help', 'am']);
      assert.equal(options.env?.ANDROID_CLI_APKSIM, '1');
      assert.equal(process.env.ANDROID_CLI_APKSIM, original);
      assert.equal(options.timeout, 4567);
      assert.ok(!options.shell);
    });

    it('rejects a CLI that lacks the instrument command', async function () {
      exec.mock.mockImplementationOnce(async () => ({stdout: 'am start'}));
      await assert.rejects(ApkSim.create(opts), /instrumentation support/);
    });

    it('distinguishes the CLI version from the runtime version', async function () {
      const sim = await ApkSim.create(opts);
      exec.mock.mockImplementationOnce(async () => ({stdout: 'droidsim 0.1.0\n'}));
      assert.equal(await sim.getVersion(), 'droidsim 0.1.0');
      assert.deepEqual(exec.mock.calls[1].arguments[1], [...prefix, 'version']);
      exec.mock.mockImplementationOnce(async () => ({stdout: '1.1.17205650\n'}));
      assert.equal(await sim.getCliVersion(), '1.1.17205650');
      assert.deepEqual(exec.mock.calls[2].arguments[1], ['--no-metrics', '--version']);
    });

    it('installs an absolute file path on the requested instance', async function () {
      const sim = await ApkSim.create(opts);
      await sim.install(path.relative(process.cwd(), import.meta.filename));
      assert.deepEqual(exec.mock.calls[1].arguments[1], [
        ...prefix,
        'install',
        '--instance',
        opts.instance,
        import.meta.filename,
      ]);
      await assert.rejects(sim.install('.'), /local APK file/);
      assert.equal(exec.mock.callCount(), 2);
    });

    it('reports both install failures and nonzero command exits', async function () {
      const sim = await ApkSim.create(opts);
      exec.mock.mockImplementationOnce(async () => ({stdout: 'Failure [INSTALL_FAILED_INVALID_APK]'}));
      await assert.rejects(sim.install(import.meta.filename), /INSTALL_FAILED_INVALID_APK/);
      const error = Object.assign(new Error('exit 2'), {stderr: 'instance busy'});
      exec.mock.mockImplementationOnce(async () => {
        throw error;
      });
      await assert.rejects(sim.listPackages(), {cause: error, message: /instance busy/});
    });

    it('lists only package names and rejects invalid data', async function () {
      const sim = await ApkSim.create(opts);
      exec.mock.mockImplementationOnce(async () => ({stdout: '[{"packageName":"org.demo","uid":10000}]'}));
      assert.deepEqual(await sim.listPackages(), ['org.demo']);
      assert.deepEqual(exec.mock.calls[1].arguments[1], [...prefix, 'list', '--instance', opts.instance, '--json']);
      exec.mock.mockImplementationOnce(async () => ({stdout: '[{}]'}));
      await assert.rejects(sim.listPackages(), /Unexpected apksim package list/);
    });

    it('rejects malformed instrumentation arguments before spawning', async function () {
      const sim = await ApkSim.create(opts);
      await assert.rejects(sim.startInstrumentation({component: '--help'}), /package\/runner/);
      await assert.rejects(
        sim.startInstrumentation({component: 'org.demo/.Test', timeoutSeconds: 0}),
        /timeoutSeconds/,
      );
    });
  });
});
