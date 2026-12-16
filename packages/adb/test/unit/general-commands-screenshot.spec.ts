import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import sinon from 'sinon';
import * as teenProcess from 'teen_process';

let currentExec: (...args: any[]) => any = async () => ({stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), code: 0});

mock.module('teen_process', {
  namedExports: {
    ...teenProcess,
    exec: (...args: any[]) => currentExec(...args),
  },
});

const {ADB} = await import('../../lib/adb.js');

const ADB_PATH = '/opt/android-sdk/platform-tools/adb';
const UDID = 'emulator-5554';
// PNG signature followed by the start of the IHDR chunk
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const EXEC_OPTS = {encoding: 'binary', isBuffer: true};

describe('takeScreenshot', function () {
  let adb: InstanceType<typeof ADB>;
  let execStub: sinon.SinonStub;

  beforeEach(function () {
    adb = new ADB();
    adb.executable.path = ADB_PATH;
    adb.setDeviceId(UDID);
    execStub = sinon.stub().resolves({stdout: PNG, stderr: Buffer.alloc(0), code: 0});
    currentExec = execStub;
  });

  afterEach(function () {
    currentExec = async () => ({stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), code: 0});
  });

  it('should return the PNG data of the default display', async function () {
    assert.deepStrictEqual(await adb.takeScreenshot(), PNG);
    sinon.assert.calledOnceWithExactly(
      execStub,
      ADB_PATH,
      ['-P', '5037', '-s', UDID, 'exec-out', 'screencap', '-p'],
      EXEC_OPTS,
    );
  });

  it('should pass a numeric display id to screencap', async function () {
    assert.deepStrictEqual(await adb.takeScreenshot(2), PNG);
    sinon.assert.calledOnceWithExactly(
      execStub,
      ADB_PATH,
      ['-P', '5037', '-s', UDID, 'exec-out', 'screencap', '-p', '-d', '2'],
      EXEC_OPTS,
    );
  });

  it('should pass display id 0 to screencap', async function () {
    await adb.takeScreenshot(0);
    sinon.assert.calledOnceWithExactly(
      execStub,
      ADB_PATH,
      ['-P', '5037', '-s', UDID, 'exec-out', 'screencap', '-p', '-d', '0'],
      EXEC_OPTS,
    );
  });

  it('should pass a 64-bit physical display id given as a string unchanged', async function () {
    // Such ids are listed by `dumpsys SurfaceFlinger --display-id` and do not fit into a JS number
    const displayId = '4619827259835644672';
    await adb.takeScreenshot(displayId);
    sinon.assert.calledOnceWithExactly(
      execStub,
      ADB_PATH,
      ['-P', '5037', '-s', UDID, 'exec-out', 'screencap', '-p', '-d', displayId],
      EXEC_OPTS,
    );
  });

  it('should reject with the adb output and the original error if screencap fails', async function () {
    const stderr = `adb: device '${UDID}' not found\n`;
    const execError = Object.assign(
      new Error(`Command '${ADB_PATH} -P 5037 -s ${UDID} exec-out screencap -p' exited with code 1`),
      {stdout: Buffer.alloc(0), stderr: Buffer.from(stderr), code: 1},
    );
    execStub.rejects(execError);
    await assert.rejects(adb.takeScreenshot(), (err: Error) => {
      assert.strictEqual(err.cause, execError);
      assert.ok(err.message.includes(stderr), err.message);
      return true;
    });
  });

  it('should report an unknown code and no output if adb exits without an exit code', async function () {
    // When adb is killed by a signal, teen_process rejects with code null and whatever output was collected (none here)
    const execError = Object.assign(
      new Error(`Command '${ADB_PATH} -P 5037 -s ${UDID} exec-out screencap -p' exited with code null`),
      {stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), code: null},
    );
    execStub.rejects(execError);
    await assert.rejects(adb.takeScreenshot(), (err: Error) => {
      assert.strictEqual(err.cause, execError);
      assert.ok(err.message.endsWith(`Code: 'unknown', output: ''`), err.message);
      return true;
    });
  });

  it('should report the spawn error code and no output if adb cannot be started', async function () {
    // A spawn error carries no stdout or stderr; teen_process only rewrites the message of an ENOENT
    const execError = Object.assign(
      new Error(`'${ADB_PATH}' executable is not found neither in the process working folder`),
      {code: 'ENOENT', errno: -2, syscall: `spawn ${ADB_PATH}`, path: ADB_PATH},
    );
    execStub.rejects(execError);
    await assert.rejects(adb.takeScreenshot(), (err: Error) => {
      assert.strictEqual(err.cause, execError);
      assert.ok(err.message.endsWith(`Code: 'ENOENT', output: ''`), err.message);
      return true;
    });
  });

  it('should reject if screencap returns no data', async function () {
    execStub.resolves({stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), code: 0});
    await assert.rejects(adb.takeScreenshot(), /Screenshot of the default display returned no data/);
  });
});
