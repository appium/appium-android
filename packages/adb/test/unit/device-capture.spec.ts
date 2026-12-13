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
  });

  it('passes the display id', async function () {
    await adb.takeScreenshot(2);
    assert.deepStrictEqual(execCalls[0][1].slice(-2), ['-d', '2']);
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
