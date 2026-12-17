import assert from 'node:assert/strict';
import {describe, it, beforeEach, mock} from 'node:test';

import * as teen_process from 'teen_process';

let currentExec: (...args: any[]) => any = async () => ({stdout: Buffer.alloc(0), stderr: '', code: 0});

mock.module('teen_process', {
  namedExports: {
    ...teen_process,
    exec: (...args: any[]) => currentExec(...args),
  },
});

const {ADB} = await import('../../lib/adb.js');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe('takeScreenshot', function () {
  let adb: InstanceType<typeof ADB>;
  let execCalls: any[][];

  beforeEach(function () {
    adb = new ADB();
    adb.executable.path = 'adb_path';
    execCalls = [];
    currentExec = async (...args: any[]) => {
      execCalls.push(args);
      return {stdout: PNG, stderr: '', code: 0};
    };
  });

  it('captures the default display through exec-out', async function () {
    assert.deepStrictEqual(await adb.takeScreenshot(), PNG);
    assert.deepStrictEqual(execCalls[0][1].slice(-3), ['exec-out', 'screencap', '-p']);
    assert.strictEqual(execCalls[0][0], 'adb_path');
    assert.deepStrictEqual(execCalls[0][2], {encoding: 'binary', isBuffer: true});
  });

  it('passes the display id', async function () {
    await adb.takeScreenshot(2);
    assert.deepStrictEqual(execCalls[0][1].slice(-2), ['-d', '2']);
  });

  it('passes display id 0', async function () {
    await adb.takeScreenshot(0);
    assert.deepStrictEqual(execCalls[0][1].slice(-2), ['-d', '0']);
  });

  it('passes a 64-bit physical display id given as a string unchanged', async function () {
    // Such ids are listed by `dumpsys SurfaceFlinger --display-id` and do not fit into a JS number
    await adb.takeScreenshot('4619827259835644672');
    assert.deepStrictEqual(execCalls[0][1].slice(-2), ['-d', '4619827259835644672']);
  });

  it('ignores a display id that is not a number', async function () {
    await adb.takeScreenshot('abc');
    assert.ok(!execCalls[0][1].includes('-d'));
  });

  it('fails if the screenshot is empty', async function () {
    currentExec = async () => ({stdout: Buffer.alloc(0), stderr: '', code: 0});
    await assert.rejects(adb.takeScreenshot(), /Screenshot of the default display returned no data/);
  });

  it('reports the stderr of a failed capture', async function () {
    currentExec = async () => {
      throw Object.assign(new Error('failed'), {code: 1, stderr: 'no such display'});
    };
    await assert.rejects(
      adb.takeScreenshot(5),
      /Screenshot of the display #5 failed\. Code: '1', output: 'no such display'/,
    );
  });

  it('decodes a Buffer stderr and keeps the exec error as the cause', async function () {
    const execError = Object.assign(new Error('failed'), {
      code: 1,
      stdout: Buffer.alloc(0),
      stderr: Buffer.from('device offline'),
    });
    currentExec = async () => {
      throw execError;
    };
    await assert.rejects(adb.takeScreenshot(), (err: Error) => {
      assert.strictEqual(err.cause, execError);
      assert.match(err.message, /Code: '1', output: 'device offline'/);
      return true;
    });
  });

  it('reports an unknown code and no output if adb exits without an exit code', async function () {
    // When adb is killed by a signal, teen_process rejects with code null and whatever output was collected (none here)
    currentExec = async () => {
      throw Object.assign(new Error('exited with code null'), {
        code: null,
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
      });
    };
    await assert.rejects(adb.takeScreenshot(), /Code: 'unknown', output: ''$/);
  });

  it('reports the spawn error code and no output if adb cannot be started', async function () {
    // A spawn error carries no stdout or stderr
    currentExec = async () => {
      throw Object.assign(new Error('spawn adb_path ENOENT'), {code: 'ENOENT', errno: -2, syscall: 'spawn adb_path'});
    };
    await assert.rejects(adb.takeScreenshot(), /Code: 'ENOENT', output: ''$/);
  });
});

describe('bugreport', function () {
  it('runs adb bugreport with the given timeout', async function () {
    const adb = new ADB();
    const calls: any[][] = [];
    adb.adbExec = (async (...args: any[]) => {
      calls.push(args);
      return 'report';
    }) as any;
    assert.strictEqual(await adb.bugreport(5000), 'report');
    assert.deepStrictEqual(calls[0], [['bugreport'], {timeout: 5000}]);
  });
});
