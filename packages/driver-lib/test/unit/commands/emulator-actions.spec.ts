import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {AndroidDriver} from '../../../lib/driver.js';

let driver: AndroidDriver;
const sandbox = sinon.createSandbox();

describe('Emulator Actions', function () {
  beforeEach(function () {
    driver = new AndroidDriver();
  });
  afterEach(function () {
    sandbox.restore();
  });
  describe('sensorSet', function () {
    it('should call sensorSet', async function () {
      const sensorSetStub = sandbox.stub(driver, 'sensorSet');
      await driver.execute('mobile:sensorSet', [{sensorType: 'light', value: 0}]);
      assert.strictEqual(sensorSetStub.calledWith('light', 0), true);
    });
    it('should be reject if arguments are missing', async function () {
      await assert.rejects(driver.execute('mobile: sensorSet', [{sensor: 'light', value: 0}]), /sensorType/);
      await assert.rejects(driver.execute('mobile:  sensorSet', [{sensorType: 'light', val: 0}]), /value/);
    });
  });
  describe('mobileShake', function () {
    it('should be mapped to mobile: shake', async function () {
      const shakeStub = sandbox.stub(driver, 'mobileShake');
      await driver.execute('mobile: shake', []);
      assert.strictEqual(shakeStub.calledOnce, true);
    });
    it('should shake the emulator', async function () {
      sandbox.stub(driver, 'isEmulator').returns(true);
      const shake = sandbox.stub().resolves();
      driver.adb = {shake} as any;
      await driver.mobileShake();
      assert.strictEqual(shake.calledOnce, true);
    });
    it('should reject on real devices', async function () {
      sandbox.stub(driver, 'isEmulator').returns(false);
      const shake = sandbox.stub().resolves();
      driver.adb = {shake} as any;
      await assert.rejects(driver.mobileShake(), /only available for emulators/);
      assert.strictEqual(shake.called, false);
    });
  });
});
