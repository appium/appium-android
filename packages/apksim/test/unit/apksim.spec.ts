import assert from 'node:assert/strict';
import {ChildProcess} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {after, afterEach, before, beforeEach, describe, it, mock} from 'node:test';
import {inspect} from 'node:util';

import {SubProcess} from 'teen_process';

import type {ApkSim as Simulator} from '../../lib/index.js';
import * as processes from '../../lib/tools/process.js';

const success = {stdout: '', stderr: '', code: 0, signal: null};
const exec = mock.fn<typeof processes.exec>(async () => ({...success, stdout: 'am [--instance X] instrument [-w]'}));
mock.module('../../lib/tools/process.js', {namedExports: {...processes, exec}});

function mockResult(overrides: Partial<processes.CommandResult>) {
  const result = {...success, ...overrides};
  exec.mock.mockImplementation(async () => result);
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
const missingCli = path.join(process.execPath, 'not-an-executable');

describe('ApkSim', function () {
  it('exports the same class as the default and named export', function () {
    assert.equal(ApkSim, DefaultApkSim);
  });

  it('rejects native Windows before looking up a missing CLI and suggests WSL 2', async function (t) {
    t.mock.method(os, 'platform', () => 'win32');
    t.mock.method(os, 'type', () => 'Windows_NT');
    await assert.rejects(ApkSim.create({...opts, androidCli: missingCli}), (err) => {
      assert.ok(err instanceof ApkSimError);
      assert.ok(err instanceof ApkSimEnvironmentError);
      assert.equal(err.name, 'ApkSimEnvironmentError');
      assert.match(err.message, /Unsupported apksim host 'win32\/.*WSL 2/);
      assert.equal(err.cause, undefined);
      return true;
    });
    assert.equal(exec.mock.callCount(), 0);
  });

  for (const [platform, type, arch, supported] of [
    ['darwin', 'Darwin', 'arm64', true],
    ['darwin', 'Darwin', 'x64', false],
    ['linux', 'Linux', 'x64', true],
    ['linux', 'Linux', 'arm64', false],
    ['freebsd', 'FreeBSD', 'x64', false],
  ] as const) {
    it(`isSupportedPlatform() returns ${supported} on ${platform}/${arch}`, function (t) {
      t.mock.method(os, 'platform', () => platform);
      t.mock.method(os, 'type', () => type);
      t.mock.method(os, 'arch', () => arch);
      assert.equal(ApkSim.isSupportedPlatform(), supported);
    });
  }
});

describe('ApkSim on a supported host', function () {
  before(function () {
    mock.method(ApkSim, 'isSupportedPlatform', () => true);
  });

  after(function () {
    mock.restoreAll();
  });

  beforeEach(function () {
    exec.mock.resetCalls();
  });

  afterEach(function () {
    exec.mock.restore();
  });

  describe('create()', function () {
    it('keeps loggers separate for different instances', async function () {
      const first = await ApkSim.create(opts);
      const second = await ApkSim.create({...opts, instance: 'second'});
      assert.notEqual(first.log, second.log);
    });

    it('creates subclasses whose command overrides can delegate to super', async function () {
      class RecordingSim extends ApkSim {
        readonly calls: string[][] = [];

        /** Record each command before delegating to the base implementation. */
        override exec(args: string[]) {
          this.calls.push(args);
          return super.exec(args);
        }
      }
      const sim = await RecordingSim.create(opts);
      assert.ok(sim instanceof RecordingSim);
      mockResult({stdout: 'v1'});
      assert.equal(await sim.getVersion(), 'v1');
      assert.deepEqual(sim.calls, [['help', 'am'], ['version']]);
    });

    it('rejects missing creation options', async function () {
      await assert.rejects(ApkSim.create(undefined as never), ApkSimArgumentError);
      assert.equal(exec.mock.callCount(), 0);
    });

    for (const [key, values] of [
      ['instance', ['', '..', '../other', '--help', 'a b', 'a/b', {toString: null}]],
      ['execTimeout', [0, -1, 1.5, NaN, 2 ** 31]],
      ['androidCli', ['', 'a\0b']],
    ] as const) {
      for (const value of values) {
        it(`rejects ${key} = ${inspect(value)} before probing the CLI`, async function () {
          await assert.rejects(ApkSim.create({...opts, [key]: value}), ApkSimArgumentError);
          assert.equal(exec.mock.callCount(), 0);
        });
      }
    }

    it('reports a missing CLI executable', async function () {
      await assert.rejects(
        ApkSim.create({...opts, androidCli: missingCli}),
        (err) => err instanceof ApkSimEnvironmentError && err.cause instanceof Error,
      );
    });

    it('checks for instrumentation support with the configured timeout', async function () {
      const sim = await ApkSim.create({...opts, execTimeout: 4567});
      const [context, args] = exec.mock.calls[0].arguments;
      assert.equal(context, sim);
      assert.deepEqual(args, [...prefix, 'help', 'am']);
      assert.equal(context.execTimeout, 4567);
    });

    for (const stdout of [
      'am instrument',
      '  am [--instance NAME] instrument [-w] [-r] PKG[/RUNNER]',
      'am start\r\n\tam  [--instance X]\tinstrument\r\n',
    ]) {
      it(`recognizes instrumentation in ${inspect(stdout)}`, async function () {
        mockResult({stdout});
        await ApkSim.create(opts);
      });
    }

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
      it(`rejects help without am instrument: ${inspect(stdout)}`, async function () {
        mockResult({stdout});
        await assert.rejects(ApkSim.create(opts), ApkSimEnvironmentError);
      });
    }

    it('preserves the probe failure as the cause of an environment error', async function () {
      mockResult({code: 1, stderr: 'unknown command am'});
      await assert.rejects(ApkSim.create(opts), (err) => {
        assert.ok(err instanceof ApkSimEnvironmentError);
        assert.ok(err.cause instanceof ApkSimCommandError);
        assert.match(err.cause.message, /unknown command am/);
        return true;
      });
    });
  });

  describe('commands', function () {
    let sim: Simulator;

    before(async function () {
      sim = await ApkSim.create(opts);
    });

    for (const [method, version, args] of [
      ['getVersion', 'droidsim 0.1.0', [...prefix, 'version']],
      ['getCliVersion', '1.1.17205650', ['--no-metrics', '--version']],
    ] as const) {
      it(`${method}() returns the trimmed version`, async function () {
        mockResult({stdout: `${version}\n`});
        assert.equal(await sim[method](), version);
        assert.deepEqual(exec.mock.calls[0].arguments[1], args);
      });
    }

    it('installs an absolute file path on the requested instance', async function () {
      await sim.install(path.relative(process.cwd(), import.meta.filename));
      assert.deepEqual(exec.mock.calls[0].arguments[1], [
        ...prefix,
        'install',
        '--instance',
        opts.instance,
        import.meta.filename,
      ]);
    });

    it('preserves the file error for a missing APK', async function () {
      await assert.rejects(
        sim.install(path.join(import.meta.filename, 'missing.apk')),
        (err) => err instanceof ApkSimArgumentError && err.cause instanceof Error,
      );
      assert.equal(exec.mock.callCount(), 0);
    });

    for (const apkPath of [undefined, '.', 'a\0b']) {
      it(`install() rejects ${inspect(apkPath)} before calling the CLI`, async function () {
        await assert.rejects(sim.install(apkPath as string), ApkSimArgumentError);
        assert.equal(exec.mock.callCount(), 0);
      });
    }

    const sparseArgs = ['list'];
    sparseArgs.length = 2;
    for (const args of [[], ['   '], sparseArgs, ['install', 'a\0b']]) {
      it(`exec() rejects ${inspect(args)} before calling the CLI`, async function () {
        await assert.rejects(sim.exec(args), ApkSimArgumentError);
        assert.equal(exec.mock.callCount(), 0);
      });
    }

    it('retains the command, exit code and stderr on failure', async function () {
      const cause = mockResult({code: 2, stderr: 'instance busy'});
      await assert.rejects(sim.listPackages(), {
        name: 'ApkSimCommandError',
        command: 'list',
        exitCode: 2,
        message: `'list' failed for instance '${opts.instance}': instance busy`,
        cause,
      });
    });

    for (const [args, expected] of [
      [['list', '--instance', 'other', '--json'], "'list' failed for instance 'other'"],
      [['--instance', 'other', 'list'], "'list' failed for instance 'other'"],
      [['help', 'unknown'], "'help' failed"],
      [['run', 'org.demo', '--', '--instance', 'app-value'], "'run' failed"],
      [['am', 'instrument', '-e', '--instance', 'extra-value', 'org.demo/.Test'], "'am' failed"],
    ] as const) {
      it(`reports the target of ${args.join(' ')} on failure`, async function () {
        mockResult({code: 2, stderr: 'invalid option'});
        await assert.rejects(sim.exec(args), {message: `${expected}: invalid option`});
        assert.deepEqual(exec.mock.calls[0].arguments[1], [...prefix, ...args]);
      });
    }

    for (const [name, install] of Object.entries({
      'install()': () => sim.install(import.meta.filename),
      'raw install': () => sim.exec(['install', 'demo.apk']),
      'raw install with --instance': () => sim.exec(['--instance', 'demo', 'install', 'demo.apk']),
    })) {
      for (const code of [0, 1]) {
        it(`${name} reports the failure from stdout with exit code ${code}`, async function () {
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
        });
      }
    }

    it('ignores failure counts in successful install output', async function () {
      mockResult({stdout: 'Failures: 0\nFailureCount: 0\nSuccess'});
      await sim.install(import.meta.filename);
    });

    for (const [stream, reason] of [
      ['stdout', 'Failure'],
      ['stdout', 'Failure: invalid APK'],
      ['stdout', 'Failure [INSTALL_FAILED_INVALID_APK]'],
      ['stdout', 'Failure\t[INSTALL_FAILED_INVALID_APK]'],
      ['stdout', 'Failure[INSTALL_FAILED_INVALID_APK]'],
      ['stderr', 'Failure [INSTALL_FAILED_INVALID_APK]'],
    ] as const) {
      it(`reports ${inspect(reason)} on ${stream} during install`, async function () {
        mockResult({[stream]: `Loading\r\n  ${reason}\r\nDone`});
        await assert.rejects(sim.install(import.meta.filename), (err) => {
          assert.ok(err instanceof ApkSimCommandError);
          assert.ok(err.message.endsWith(reason));
          return true;
        });
      });
    }

    it('bounds error diagnostics without truncating successful output', async function () {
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
      const cause = mockResult({code: null, failure: 'Timed out after 100 ms'});
      await assert.rejects(sim.getCliVersion(), {
        name: 'ApkSimCommandError',
        command: '--version',
        exitCode: null,
        cause,
      });
    });

    it('lists only package names for the requested instance', async function () {
      mockResult({stdout: '[{"packageName":"org.demo","uid":10000}]'});
      assert.deepEqual(await sim.listPackages(), ['org.demo']);
      assert.deepEqual(exec.mock.calls[0].arguments[1], [...prefix, 'list', '--instance', opts.instance, '--json']);
    });

    for (const stdout of ['[{}]', '[{"packageName":""}]', '[{"packageName":" "}]', '[null]', '{}']) {
      it(`listPackages() rejects ${inspect(stdout)}`, async function () {
        mockResult({stdout});
        await assert.rejects(sim.listPackages(), ApkSimOutputError);
      });
    }

    it('preserves the syntax error for a malformed package list', async function () {
      mockResult({stdout: 'not JSON'});
      await assert.rejects(
        sim.listPackages(),
        (err) => err instanceof ApkSimOutputError && err.cause instanceof SyntaxError,
      );
    });

    const component = 'org.demo/.Test';

    for (const options of [
      undefined,
      {},
      {app: process.execPath, appPackage: 'demo'},
      {app: missingCli},
      {appPackage: '--help'},
      {appPackage: 'demo', appActivity: 'demo/.Main'},
      {appPackage: 'demo', profile: '--fresh'},
      {appPackage: 'demo', appActivity: ''},
      {appPackage: 'demo', window: 'yes'},
      {appPackage: 'demo', onStderrLine: 'x'},
      {appPackage: 'demo', env: null},
      {appPackage: 'demo', env: []},
      {appPackage: 'demo', env: {'bad=key': 'value'}},
      {appPackage: 'demo', env: {key: 123}},
      {appPackage: 'demo', timeoutSeconds: -1},
      {appPackage: 'demo', onStdoutLine: true},
    ]) {
      it(`startApp() rejects ${inspect(options)} before spawning`, async function (t) {
        const start = t.mock.method(SubProcess.prototype, 'start', async () => {});
        await assert.rejects(sim.startApp(options as never), ApkSimArgumentError);
        assert.equal(start.mock.callCount(), 0);
      });
    }

    it('validates launch options before accessing the APK', async function () {
      await assert.rejects(sim.startApp({app: missingCli, timeoutSeconds: -1}), /timeoutSeconds/);
    });

    it('wraps errors starting an instrumentation process', async function (t) {
      const cause = new Error('spawn failed');
      t.mock.method(SubProcess.prototype, 'start', async () => {
        throw cause;
      });
      await assert.rejects(sim.startInstrumentation({component}), {
        name: 'ApkSimCommandError',
        command: 'instrument',
        cause,
      });
    });

    for (const phase of ['startup', 'exit'] as const) {
      it(`preserves the original result when cleanup fails during ${phase}`, async function (t) {
        const child = Object.assign(new ChildProcess(), {pid: 1234});
        const failure = new Error('startup failed');
        const denied = new Error('permission denied');
        const warn = t.mock.method(sim.log, 'warn', () => {});
        const kill = t.mock.method(process, 'kill', () => {
          throw denied;
        });
        t.mock.method(SubProcess.prototype, 'start', async function (this: SubProcess) {
          this.proc = child;
          if (phase === 'startup') {
            throw failure;
          }
        });

        const started = sim.startInstrumentation({component});
        if (phase === 'startup') {
          await assert.rejects(started, {name: 'ApkSimCommandError', cause: failure});
        } else {
          const run = await started;
          child.emit('exit', 0, null);
          child.emit('close', 0, null);
          assert.deepEqual(await run.exited, {code: 0, signal: null});
          await assert.rejects(run.stop(), {name: 'ApkSimCommandError', cause: denied});
        }
        assert.equal(kill.mock.callCount(), 1);
        assert.equal(warn.mock.callCount(), 1);
      });
    }

    for (const options of [
      undefined,
      {component: '--help'},
      {component: {toString: null}},
      {component, timeoutSeconds: 0},
      {component, window: 'false'},
      {component, extras: null},
      {component, extras: new Map()},
      {component, extras: {x: 1}},
      {component, onStdoutLine: 'log'},
      {component, onStderrLine: 'log'},
    ]) {
      it(`startInstrumentation() rejects ${inspect(options)} before spawning`, async function (t) {
        const start = t.mock.method(SubProcess.prototype, 'start', async () => {});
        await assert.rejects(sim.startInstrumentation(options as never), ApkSimArgumentError);
        assert.equal(start.mock.callCount(), 0);
      });
    }
  });
});
