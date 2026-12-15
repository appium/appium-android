import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import {SubProcess} from 'teen_process';

import * as processes from '../../lib/tools/process.js';

const success = (stdout: string) => ({stdout, stderr: '', code: 0, signal: null});
const exec = mock.fn<typeof processes.exec>(async () => success('am [--instance X] instrument [-w]'));
mock.module('../../lib/tools/process.js', {namedExports: {...processes, exec}});

const {
  ApkSim,
  default: DefaultApkSim,
  ApkSimError,
  ApkSimArgumentError,
  ApkSimEnvironmentError,
  ApkSimCommandError,
  ApkSimOutputError,
} = await import('../../lib/index.js');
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

  it('rejects native Windows before looking up a missing CLI and suggests WSL 2', async function () {
    mock.method(os, 'platform', () => 'win32');
    mock.method(os, 'type', () => 'Windows_NT');
    const androidCli = path.join(process.execPath, 'not-an-executable');
    await assert.rejects(ApkSim.create({...opts, androidCli}), (err) => {
      assert.ok(err instanceof ApkSimError);
      assert.ok(err instanceof ApkSimEnvironmentError);
      assert.equal(err.name, 'ApkSimEnvironmentError');
      assert.match(err.message, /Unsupported apksim host 'win32\/.*WSL 2/);
      assert.equal(err.cause, undefined);
      return true;
    });
    assert.equal(exec.mock.callCount(), 0);
  });

  it('checks both operating system and architecture', function () {
    for (const [platform, type, arch, supported] of [
      ['darwin', 'Darwin', 'arm64', true],
      ['darwin', 'Darwin', 'x64', false],
      ['linux', 'Linux', 'x64', true],
      ['linux', 'Linux', 'arm64', false],
      ['freebsd', 'FreeBSD', 'x64', false],
    ] as const) {
      mock.method(os, 'platform', () => platform);
      mock.method(os, 'type', () => type);
      mock.method(os, 'arch', () => arch);
      assert.equal(ApkSim.isSupportedPlatform(), supported);
      mock.restoreAll();
    }
  });

  describe('commands', function () {
    beforeEach(function () {
      mock.method(ApkSim, 'isSupportedPlatform', () => true);
    });

    it('creates subclasses whose command overrides can delegate to super', async function () {
      class RecordingSim extends ApkSim {
        readonly calls: string[][] = [];

        /** Record each command before delegating to the base implementation. */
        override apksimExec(args: string[]) {
          this.calls.push(args);
          return super.apksimExec(args);
        }
      }
      const sim = await RecordingSim.create(opts);
      assert.ok(sim instanceof RecordingSim);
      exec.mock.mockImplementationOnce(async () => success('v1'));
      assert.equal(await sim.getVersion(), 'v1');
      assert.deepEqual(sim.calls, [['help', 'am'], ['version']]);
    });

    it('rejects invalid instance names and timeouts', async function () {
      for (const instance of ['', '..', '../other', '--help', 'a b', 'a/b']) {
        await assert.rejects(ApkSim.create({...opts, instance}), ApkSimArgumentError);
      }
      for (const execTimeout of [0, -1, 1.5, NaN, 2 ** 31]) {
        await assert.rejects(ApkSim.create({...opts, execTimeout}), ApkSimArgumentError);
      }
      assert.equal(exec.mock.callCount(), 0);
    });

    it('reports a missing CLI executable', async function () {
      await assert.rejects(
        ApkSim.create({...opts, androidCli: path.join(process.execPath, 'not-an-executable')}),
        (err) => err instanceof ApkSimEnvironmentError && err.cause instanceof Error,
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
    });

    it('rejects a CLI that lacks the instrument command', async function () {
      exec.mock.mockImplementationOnce(async () => success('am start'));
      await assert.rejects(ApkSim.create(opts), ApkSimEnvironmentError);
    });

    it('distinguishes the CLI version from the runtime version', async function () {
      const sim = await ApkSim.create(opts);
      exec.mock.mockImplementationOnce(async () => success('droidsim 0.1.0\n'));
      assert.equal(await sim.getVersion(), 'droidsim 0.1.0');
      assert.deepEqual(exec.mock.calls[1].arguments[1], [...prefix, 'version']);
      exec.mock.mockImplementationOnce(async () => success('1.1.17205650\n'));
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
      await assert.rejects(sim.install('.'), ApkSimArgumentError);
      assert.equal(exec.mock.callCount(), 2);
    });

    it('preserves file errors and rejects an empty command before calling the CLI', async function () {
      const sim = await ApkSim.create(opts);
      await assert.rejects(
        sim.install(path.join(import.meta.filename, 'missing.apk')),
        (err) => err instanceof ApkSimArgumentError && err.cause instanceof Error,
      );
      await assert.rejects(sim.apksimExec([]), ApkSimArgumentError);
      assert.equal(exec.mock.callCount(), 1);
    });

    it('reports both install failures and nonzero command exits', async function () {
      const sim = await ApkSim.create(opts);
      exec.mock.mockImplementationOnce(async () => success('Failure [INSTALL_FAILED_INVALID_APK]'));
      await assert.rejects(sim.install(import.meta.filename), {
        name: 'ApkSimCommandError',
        command: 'install',
        exitCode: 0,
        message: /INSTALL_FAILED_INVALID_APK/,
      });
      const error = {...success(''), code: 2, stderr: 'instance busy'};
      exec.mock.mockImplementationOnce(async () => error);
      await assert.rejects(sim.listPackages(), (err) => {
        assert.ok(err instanceof ApkSimCommandError);
        assert.equal(err.command, 'list');
        assert.equal(err.exitCode, 2);
        assert.equal(err.cause, error);
        assert.match(err.message, /instance busy/);
        return true;
      });
    });

    it('prefers the installation failure on stdout over diagnostic logs on stderr', async function () {
      const sim = await ApkSim.create(opts);
      const cause = {...success('Loading\nFailure [INSTALL_PARSE_FAILED_NOT_APK]\n'), code: 1, stderr: 'VM logs'};
      exec.mock.mockImplementationOnce(async () => cause);
      await assert.rejects(sim.install(import.meta.filename), {
        name: 'ApkSimCommandError',
        command: 'install',
        exitCode: 1,
        message: /Failure \[INSTALL_PARSE_FAILED_NOT_APK\]$/,
        cause,
      });
    });

    it('preserves timeouts when querying the Android CLI version', async function () {
      const sim = await ApkSim.create(opts);
      const cause = {...success(''), code: null, failure: 'Timed out after 100 ms'};
      exec.mock.mockImplementationOnce(async () => cause);
      await assert.rejects(sim.getCliVersion(), {
        name: 'ApkSimCommandError',
        command: '--version',
        exitCode: null,
        cause,
      });
    });

    it('lists only package names and rejects invalid data', async function () {
      const sim = await ApkSim.create(opts);
      exec.mock.mockImplementationOnce(async () => success('[{"packageName":"org.demo","uid":10000}]'));
      assert.deepEqual(await sim.listPackages(), ['org.demo']);
      assert.deepEqual(exec.mock.calls[1].arguments[1], [...prefix, 'list', '--instance', opts.instance, '--json']);
      exec.mock.mockImplementationOnce(async () => success('[{}]'));
      await assert.rejects(sim.listPackages(), ApkSimOutputError);
      exec.mock.mockImplementationOnce(async () => success('[{"packageName":""}]'));
      await assert.rejects(sim.listPackages(), ApkSimOutputError);
      exec.mock.mockImplementationOnce(async () => success('not JSON'));
      await assert.rejects(
        sim.listPackages(),
        (err) => err instanceof ApkSimOutputError && err.cause instanceof SyntaxError,
      );
    });

    it('wraps errors starting an instrumentation process', async function () {
      const sim = await ApkSim.create(opts);
      const cause = new Error('spawn failed');
      mock.method(SubProcess.prototype, 'start', async () => {
        throw cause;
      });
      await assert.rejects(sim.startInstrumentation({component: 'org.demo/.Test'}), {
        name: 'ApkSimCommandError',
        command: 'instrument',
        cause,
      });
    });

    it('rejects malformed instrumentation arguments before spawning', async function () {
      const sim = await ApkSim.create(opts);
      await assert.rejects(sim.startInstrumentation({component: '--help'}), ApkSimArgumentError);
      await assert.rejects(
        sim.startInstrumentation({component: 'org.demo/.Test', timeoutSeconds: 0}),
        ApkSimArgumentError,
      );
    });

    it('reports invalid JavaScript arguments as ApkSimArgumentError before launch', async function () {
      await assert.rejects(ApkSim.create(undefined as never), ApkSimArgumentError);
      await assert.rejects(ApkSim.create({...opts, androidCli: ''}), ApkSimArgumentError);
      const sim = await ApkSim.create(opts);
      await assert.rejects(sim.install(undefined as never), ApkSimArgumentError);
      await assert.rejects(sim.apksimExec(['install', 'a\0b']), ApkSimArgumentError);
      await assert.rejects(sim.startInstrumentation(undefined as never), ApkSimArgumentError);
      for (const invalid of [
        {window: 'false'},
        {extras: null},
        {extras: new Map()},
        {extras: {x: 1}},
        {onStdoutLine: 'log'},
      ]) {
        await assert.rejects(
          sim.startInstrumentation({component: 'org.demo/.Test', ...invalid} as never),
          ApkSimArgumentError,
        );
      }
      assert.equal(exec.mock.callCount(), 1);
    });
  });
});
