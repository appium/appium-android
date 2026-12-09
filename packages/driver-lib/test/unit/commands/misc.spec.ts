import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import {ADB} from 'appium-adb';
import {SettingsApp} from 'io.appium.settings';
import sinon from 'sinon';

import {AndroidDriver} from '../../../lib/driver.js';

let driver: AndroidDriver;
const sandbox = sinon.createSandbox();

describe('General', function () {
  beforeEach(function () {
    driver = new AndroidDriver();
    driver.adb = new ADB();
    driver.caps = {} as any;
    driver.opts = {} as any;
  });
  afterEach(function () {
    sandbox.restore();
  });
  describe('setUrl', function () {
    it('should set url', async function () {
      driver.opts = {appPackage: 'pkg'} as any;
      const startUriStub = sandbox.stub(driver.adb, 'startUri');
      await driver.setUrl('url');
      assert.strictEqual(startUriStub.calledWithExactly('url', 'pkg'), true);
    });
  });
  describe('getDisplayDensity', function () {
    it('should return the display density of a device', async function () {
      driver.adb.shell = (() => Promise.resolve('123')) as any;
      assert.strictEqual(await driver.getDisplayDensity(), 123);
    });
    it('should return the display density of an emulator', async function () {
      driver.adb.shell = ((cmd: any) => {
        const joinedCmd = cmd.join(' ');
        if (joinedCmd.indexOf('ro.sf') !== -1) {
          // device property look up
          return Promise.resolve('');
        } else if (joinedCmd.indexOf('qemu.sf') !== -1) {
          // emulator property look up
          return Promise.resolve('456');
        }
        return Promise.resolve('');
      }) as any;
      assert.strictEqual(await driver.getDisplayDensity(), 456);
    });
    it("should throw an error if the display density property can't be found", async function () {
      driver.adb.shell = (() => Promise.resolve('')) as any;
      await assert.rejects(driver.getDisplayDensity(), /Failed to get display density property/);
    });
    it('should throw and error if the display density is not a number', async function () {
      driver.adb.shell = (() => Promise.resolve('abc')) as any;
      await assert.rejects(driver.getDisplayDensity(), /Failed to get display density property/);
    });
  });
  describe('mobile: listSms', function () {
    let getSmsList: sinon.SinonStub;

    beforeEach(function () {
      const settingsApp = new SettingsApp({adb: driver.adb});
      driver._settingsApp = settingsApp;
      getSmsList = sandbox.stub(settingsApp, 'getSmsList').resolves({items: [], total: 0});
    });

    it('should pass the maximum number of messages', async function () {
      assert.deepStrictEqual(await driver.execute('mobile: listSms', [{max: 5}]), {items: [], total: 0});
      assert.deepStrictEqual(getSmsList.args, [[{max: 5}]]);
    });

    it('should leave the maximum to the settings app when it is not given', async function () {
      await driver.execute('mobile: listSms', []);
      assert.deepStrictEqual(getSmsList.args, [[{max: undefined}]]);
    });
  });
});
