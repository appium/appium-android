import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import {SubProcess} from 'teen_process';

import * as processes from '../../lib/tools/process.js';

const success = {stdout: '', stderr: '', code: 0, signal: null};
const exec = mock.fn<typeof processes.exec>(async () => ({...success, stdout: 'am [--instance X] instrument [-w]'}));
mock.module('../../lib/tools/process.js', {namedExports: {...processes, exec}});

function mockResult(overrides: Partial<processes.CommandResult>) {
  const result = {...success, ...overrides};
  exec.mock.mockImplementationOnce(async () => result);
  return result;
}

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
      mockResult({stdout: 'v1'});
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

    it('checks for instrumentation support with the configured timeout', async function () {
      const sim = await ApkSim.create({...opts, execTimeout: 4567});
      const [cmd, args, options] = exec.mock.calls[0].arguments;
      assert.equal(cmd, sim.androidCli);
      assert.deepEqual(args, [...prefix, 'help', 'am']);
      assert.equal(options.timeout, 4567);
    });

    it('recognizes am instrument with and without an instance option', async function () {
      for (const stdout of [
        'am instrument',
        '  am [--instance NAME] instrument [-w] [-r] PKG[/RUNNER]',
        'am start\r\n\tam  [--instance X]\tinstrument\r\n',
      ]) {
        mockResult({stdout});
        await ApkSim.create(opts);
      }
    });

    it('only accepts instrument in the am subcommand position', async function () {
      for (const stdout of [
        '',
        'am start\nCannot instrument this device',
        'am cannot instrument this device',
        'am instrumented',
        'am instrument-test',
        'am [--instance X] start [-W]',
        'am [--instance',
        'am [--instance ] instrument',
        'am [--instance X instrument',
        'am\ninstrument',
      ]) {
        mockResult({stdout});
        await assert.rejects(ApkSim.create(opts), ApkSimEnvironmentError, stdout);
      }
    });

    it('preserves the probe failure as the cause of an environment error', async function () {
      mockResult({code: 1, stderr: 'unknown command am'});
      await assert.rejects(ApkSim.create(opts), (err) => {
        assert.ok(err instanceof ApkSimEnvironmentError);
        assert.ok(err.cause instanceof ApkSimCommandError);
        assert.match(err.cause.message, /unknown command am/);
        return true;
      });
    });

    it('distinguishes the CLI version from the runtime version', async function () {
      const sim = await ApkSim.create(opts);
      mockResult({stdout: 'droidsim 0.1.0\n'});
      assert.equal(await sim.getVersion(), 'droidsim 0.1.0');
      assert.deepEqual(exec.mock.calls[1].arguments[1], [...prefix, 'version']);
      mockResult({stdout: '1.1.17205650\n'});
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

    it('retains the command, exit code and stderr on failure', async function () {
      const sim = await ApkSim.create(opts);
      const cause = mockResult({code: 2, stderr: 'instance busy'});
      await assert.rejects(sim.listPackages(), {
        name: 'ApkSimCommandError',
        command: 'list',
        exitCode: 2,
        message: /instance busy/,
        cause,
      });
    });

    it('handles install failures consistently for high-level and raw commands', async function () {
      const sim = await ApkSim.create(opts);
      for (const code of [0, 1]) {
        for (const install of [
          () => sim.install(import.meta.filename),
          () => sim.apksimExec(['install', 'demo.apk']),
          () => sim.apksimExec(['--instance', 'demo', 'install', 'demo.apk']),
        ]) {
          const cause = mockResult({
            stdout: 'Loading\nFailure [INSTALL_PARSE_FAILED_NOT_APK]\n',
            code,
            stderr: 'VM logs',
          });
          await assert.rejects(install(), {
            name: 'ApkSimCommandError',
            command: 'install',
            exitCode: code,
            message: /Failure \[INSTALL_PARSE_FAILED_NOT_APK\]$/,
            cause,
          });
        }
      }
    });

    it('distinguishes install failure lines from similar diagnostic text', async function () {
      const sim = await ApkSim.create(opts);
      mockResult({stdout: 'Failures: 0\nFailureCount: 0\nSuccess'});
      await sim.install(import.meta.filename);
      for (const reason of [
        'Failure',
        'Failure: invalid APK',
        'Failure [INSTALL_FAILED_INVALID_APK]',
        'Failure\t[INSTALL_FAILED_INVALID_APK]',
        'Failure[INSTALL_FAILED_INVALID_APK]',
      ]) {
        mockResult({stdout: `Loading\r\n  ${reason}\r\nDone`});
        await assert.rejects(sim.install(import.meta.filename), (err) => {
          assert.ok(err instanceof ApkSimCommandError);
          assert.ok(err.message.endsWith(reason));
          return true;
        });
      }
    });

    it('bounds error diagnostics without truncating successful output', async function () {
      const sim = await ApkSim.create(opts);
      const output = 'x'.repeat(8192);
      mockResult({stdout: output});
      assert.equal(await sim.getVersion(), output);
      mockResult({stdout: output, stderr: output, code: 1});
      await assert.rejects(sim.getVersion(), (err) => {
        assert.ok(err instanceof ApkSimCommandError);
        assert.ok(err.message.length < output.length);
        const {stdout, stderr} = err.cause as {stdout: string; stderr: string};
        assert.equal(stdout.length, 4096);
        assert.equal(stderr.length, 4096);
        return true;
      });
    });

    it('preserves timeouts when querying the Android CLI version', async function () {
      const sim = await ApkSim.create(opts);
      const cause = mockResult({code: null, failure: 'Timed out after 100 ms'});
      await assert.rejects(sim.getCliVersion(), {
        name: 'ApkSimCommandError',
        command: '--version',
        exitCode: null,
        cause,
      });
    });

    it('lists only package names and rejects invalid data', async function () {
      const sim = await ApkSim.create(opts);
      mockResult({stdout: '[{"packageName":"org.demo","uid":10000}]'});
      assert.deepEqual(await sim.listPackages(), ['org.demo']);
      assert.deepEqual(exec.mock.calls[1].arguments[1], [...prefix, 'list', '--instance', opts.instance, '--json']);
      for (const stdout of ['[{}]', '[{"packageName":""}]', '{}']) {
        mockResult({stdout});
        await assert.rejects(sim.listPackages(), ApkSimOutputError);
      }
      mockResult({stdout: 'not JSON'});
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
