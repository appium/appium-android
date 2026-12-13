import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, before} from 'node:test';

import {fs} from '@appium/support';

import {ADB} from '../../lib/adb.js';
import {getResourcePath} from '../../lib/utils/index.js';
import {E2E_TIMEOUT} from './setup.js';

const DEFAULT_CERTIFICATE = path.join('keys', 'testkey.x509.pem');
const avdName = process.env.ANDROID_AVD || 'Android Emulator';

describe('system calls', {timeout: E2E_TIMEOUT}, function () {
  let adb: ADB;

  before(async function () {
    adb = await ADB.createADB();
  });
  it('waitForEmulatorReady should succeed', async function () {
    await adb.waitForEmulatorReady();
  });
  it('device discovery should find the connected device', async function () {
    assert.ok((await adb.getConnectedDevices()).length > 0);
    assert.ok((await adb.getDevicesWithRetry()).length > 0);
    assert.ok((await adb.getConnectedEmulators()).length > 0);
    assert.strictEqual(await adb.isDeviceConnected(), true);
    assert.ok((await adb.adbExec('devices')).includes('List of devices attached'));
  });
  it('shell should execute command in adb shell ', async function () {
    const apiLevel = await adb.getApiLevel();
    assert.strictEqual(await adb.shell(['getprop', 'ro.build.version.sdk']), `${apiLevel}`);
  });
  it('shell should return stderr from adb with full output', async function () {
    const fullShellOutput = await adb.shell(['content', 'read', '--uri', 'content://doesnotexist'], {
      outputFormat: adb.EXEC_OUTPUT_FORMAT.FULL,
    });
    assert.ok(fullShellOutput.stderr.includes('Error while accessing provider'));
  });
  it('shell should return stdout from adb shell with full output', async function () {
    const apiLevel = await adb.getApiLevel();
    const fullShellOutput = await adb.shell(['getprop', 'ro.build.version.sdk'], {
      outputFormat: adb.EXEC_OUTPUT_FORMAT.FULL,
    });
    assert.strictEqual(fullShellOutput.stderr, '');
    assert.strictEqual(fullShellOutput.stdout, `${apiLevel}`);
  });
  it('getRunningAVD and getRunningAVDWithRetry should find the running avd', async function () {
    assert.notStrictEqual(await adb.getRunningAVD(avdName), null);
    assert.notStrictEqual(await adb.getRunningAVDWithRetry(avdName), null);
  });
  it('waitForDevice should get all connected avds', async function () {
    await adb.waitForDevice(2);
  });
  it('fileExists and ls should reflect the device file system', async function () {
    assert.strictEqual(await adb.fileExists('/foo/bar/baz.zip'), false);
    assert.strictEqual(await adb.fileExists('/data/local/tmp'), true);
    assert.deepStrictEqual(await adb.ls('/foo/bar'), []);
    await adb.shell(['touch', '/data/local/tmp/test']);
    assert.ok((await adb.ls('/data/local/tmp')).includes('test'));
  });
  it('should check if the given certificate is already installed', async function () {
    const certBuffer = await fs.readFile(await getResourcePath(DEFAULT_CERTIFICATE));
    assert.strictEqual(await adb.isMitmCertificateInstalled(certBuffer), false);
  });
});
