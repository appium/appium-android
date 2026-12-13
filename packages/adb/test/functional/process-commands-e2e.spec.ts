import assert from 'node:assert/strict';
import {describe, it, before, type TestContext} from 'node:test';

import {waitForCondition} from 'asyncbox';

import {ADB} from '../../lib/adb.js';
import {E2E_TIMEOUT, APIDEMOS_PKG, APIDEMOS_ACTIVITY, getApiDemosPath, ensureRootAccess} from './setup.js';

describe('process commands', {timeout: E2E_TIMEOUT}, function () {
  let adb: ADB;
  let apiDemosPath: string;
  const androidInstallTimeout = 90000;

  before(async function () {
    adb = await ADB.createADB({adbExecTimeout: 60000});
    apiDemosPath = await getApiDemosPath();
  });

  it('should find a process, its pids and resolve the name by pid', async function () {
    assert.strictEqual(await adb.processExists('com.android.systemui'), true);
    assert.ok((await adb.getProcessIdsByName('com.android.phone')).length > 0);
    const pids = await adb.getProcessIdsByName('com.android.systemui');
    assert.ok(pids.length > 0);
    assert.strictEqual(await adb.getProcessNameById(pids[0]), 'com.android.systemui');
  });

  it('should be able to kill processes by name', async function (ctx: TestContext) {
    if (!(await ensureRootAccess(adb))) {
      return ctx.skip();
    }

    // Install and start the test app
    await adb.install(apiDemosPath, {
      timeout: androidInstallTimeout,
      grantPermissions: true,
    });
    await adb.startApp({pkg: APIDEMOS_PKG, activity: APIDEMOS_ACTIVITY});

    // Verify the process is running
    const pids = await adb.getProcessIdsByName(APIDEMOS_PKG);
    assert.ok(pids.length > 0);

    // Kill the processes by name
    await adb.killProcessesByName(APIDEMOS_PKG);

    // Verify the process is no longer running
    await waitForCondition(async () => !(await adb.processExists(APIDEMOS_PKG)), {
      waitMs: 5000,
      intervalMs: 500,
    });
  });

  it('should be able to kill process by PID', async function (ctx: TestContext) {
    if (!(await ensureRootAccess(adb))) {
      return ctx.skip();
    }

    // Install and start the test app
    await adb.install(apiDemosPath, {
      timeout: androidInstallTimeout,
      grantPermissions: true,
    });
    await adb.startApp({pkg: APIDEMOS_PKG, activity: APIDEMOS_ACTIVITY});

    // Get the process ID
    const pids = await adb.getProcessIdsByName(APIDEMOS_PKG);
    assert.ok(pids.length > 0);
    const pid = pids[0];

    // Kill the process by PID
    await adb.killProcessByPID(pid);

    // Verify the process is no longer running
    await waitForCondition(async () => !(await adb.processExists(APIDEMOS_PKG)), {
      waitMs: 5000,
      intervalMs: 500,
    });
  });
});
