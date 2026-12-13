import assert from 'node:assert/strict';
import {describe, it, afterEach} from 'node:test';

import sinon from 'sinon';

import {ADB} from '../../lib/adb.js';

describe('device settings', function () {
  afterEach(function () {
    sinon.restore();
  });

  describe('getDeviceIdleWhitelist', function () {
    it('returns the trimmed non-empty lines of the dumpsys output', async function () {
      const adb = new ADB();
      const shell = sinon
        .stub(adb, 'shell')
        .resolves('\nsystem,com.android.shell,2000\r\n  user,io.appium.settings,10157  \n\n');
      assert.deepStrictEqual(await adb.getDeviceIdleWhitelist(), [
        'system,com.android.shell,2000',
        'user,io.appium.settings,10157',
      ]);
      sinon.assert.calledOnceWithExactly(shell, ['dumpsys', 'deviceidle', 'whitelist']);
    });

    it('returns an empty list if nothing is whitelisted', async function () {
      const adb = new ADB();
      sinon.stub(adb, 'shell').resolves('\n');
      assert.deepStrictEqual(await adb.getDeviceIdleWhitelist(), []);
    });
  });

  describe('addToDeviceIdleWhitelist', function () {
    it('does nothing if no packages are given', async function () {
      const adb = new ADB();
      const shellChunks = sinon.stub(adb, 'shellChunks').resolves();
      assert.strictEqual(await adb.addToDeviceIdleWhitelist(), false);
      sinon.assert.notCalled(shellChunks);
    });

    it('adds every package with the plus prefix', async function () {
      const adb = new ADB();
      const shellChunks = sinon.stub(adb, 'shellChunks').resolves();
      assert.strictEqual(await adb.addToDeviceIdleWhitelist('a.b', 'c.d'), true);
      sinon.assert.calledOnce(shellChunks);
      const [builder, packages, opts] = shellChunks.firstCall.args;
      assert.deepStrictEqual(packages, ['a.b', 'c.d']);
      assert.deepStrictEqual(builder('a.b'), ['dumpsys', 'deviceidle', 'whitelist', '+a.b']);
      assert.deepStrictEqual(opts, {quoteArgs: true});
    });
  });
});
