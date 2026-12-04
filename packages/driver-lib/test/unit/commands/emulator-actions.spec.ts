import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import {ADB} from 'appium-adb';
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
  describe('sensorGet', function () {
    it('should return the sensor value from adb', async function () {
      driver.adb = new ADB();
      sandbox.stub(driver, 'isEmulator').returns(true);
      const sensorGetStub = sandbox.stub(driver.adb, 'sensorGet').resolves([0, 9.81, 0]);
      assert.deepStrictEqual(await driver.execute('mobile: sensorGet', [{sensorType: 'acceleration'}]), [0, 9.81, 0]);
      assert.strictEqual(sensorGetStub.calledOnceWith('acceleration'), true);
    });
    it('should reject if sensorType is missing', async function () {
      await assert.rejects(driver.execute('mobile: sensorGet', [{sensor: 'acceleration'}]), /sensorType/);
    });
    it('should reject real devices', async function () {
      driver.adb = new ADB();
      sandbox.stub(driver, 'isEmulator').returns(false);
      const sensorGetStub = sandbox.stub(driver.adb, 'sensorGet');
      await assert.rejects(
        driver.execute('mobile: sensorGet', [{sensorType: 'acceleration'}]),
        /only available for emulators/,
      );
      assert.strictEqual(sensorGetStub.called, false);
    });
  });
});
