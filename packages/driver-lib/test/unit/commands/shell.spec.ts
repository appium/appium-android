import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';
import type {TestContext} from 'node:test';

import {ADB} from 'appium-adb';
import {errors} from 'appium/driver.js';
import sinon from 'sinon';
import * as teenProcess from 'teen_process';

import type * as ShellModule from '../../../lib/commands/shell.js';
import {AndroidDriver} from '../../../lib/driver.js';

const SHELL_PATH = '../../../lib/commands/shell.js';

let importCounter = 0;
function importFresh(specifier: string) {
  return import(`${specifier}?mock=${importCounter++}`);
}

async function mockShell(t: TestContext, execStub: sinon.SinonStub) {
  t.mock.module('teen_process', {
    namedExports: {
      ...teenProcess,
      exec: execStub,
    },
  });
  return (await importFresh(SHELL_PATH)) as typeof ShellModule;
}

describe('mobileShell', function () {
  let driver: AndroidDriver;
  const sandbox = sinon.createSandbox();

  beforeEach(function () {
    driver = new AndroidDriver();
    driver.adb = new ADB();
    driver.adb.executable.path = '/usr/bin/adb';
    driver.adb.executable.defaultArgs = ['-s', 'emulator-5554'];
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('rejects when the adb_shell insecure feature is not enabled', async function () {
    await assert.rejects(driver.mobileShell('echo'), /Potentially insecure feature 'adb_shell'/);
  });

  it('rejects when command is not a string', async function (t) {
    const execStub = sandbox.stub();
    const {mobileShell} = await mockShell(t, execStub);
    driver.allowInsecure = ['*:adb_shell'];

    await assert.rejects(
      mobileShell.call(driver, 123 as unknown as string),
      (err: unknown) => err instanceof errors.InvalidArgumentError && /mandatory/.test(err.message),
    );
    assert.strictEqual(execStub.called, false);
  });

  it('runs adb shell with default timeout and returns stdout', async function (t) {
    const execStub = sandbox.stub().resolves({stdout: 'ok\n', stderr: ''});
    const {mobileShell} = await mockShell(t, execStub);
    driver.allowInsecure = ['*:adb_shell'];

    const output = await mobileShell.call(driver, 'getprop', ['ro.build.version.sdk']);

    assert.strictEqual(output, 'ok\n');
    assert.strictEqual(execStub.callCount, 1);
    assert.deepStrictEqual(execStub.firstCall.args, [
      '/usr/bin/adb',
      ['-s', 'emulator-5554', 'shell', 'getprop', 'ro.build.version.sdk'],
      {timeout: 20000},
    ]);
  });

  it('wraps a non-array args value and forwards custom timeout and stderr', async function (t) {
    const execStub = sandbox.stub().resolves({stdout: 'out', stderr: 'warn'});
    const {mobileShell} = await mockShell(t, execStub);
    driver.allowInsecure = ['*:adb_shell'];

    const output = await mobileShell.call(driver, 'ls', '/sdcard' as unknown as string[], 5000, true);

    assert.deepStrictEqual(output, {stdout: 'out', stderr: 'warn'});
    assert.deepStrictEqual(execStub.firstCall.args, [
      '/usr/bin/adb',
      ['-s', 'emulator-5554', 'shell', 'ls', '/sdcard'],
      {timeout: 5000},
    ]);
  });

  it('wraps execution failures with stdout and stderr context', async function (t) {
    const execErr = Object.assign(new Error('Command failed'), {
      stdout: 'partial out',
      stderr: 'permission denied',
    });
    const execStub = sandbox.stub().rejects(execErr);
    const {mobileShell} = await mockShell(t, execStub);
    driver.allowInsecure = ['*:adb_shell'];

    await assert.rejects(
      mobileShell.call(driver, 'id'),
      /Cannot execute the 'id' shell command\. Original error: Command failed\. StdOut: partial out\. StdErr: permission denied/,
    );
  });
});
