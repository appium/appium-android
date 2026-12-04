import assert from 'node:assert/strict';
import {describe, it, before, type TestContext} from 'node:test';

import {ADB} from '../../lib/adb.js';

describe('emulator commands', function () {
  let adb: ADB;

  before(async function () {
    adb = await ADB.createADB();
    const devices = await adb.getConnectedEmulators();
    adb.setDevice(devices[0]);
  });

  describe('execEmuConsoleCommand', function () {
    it('should print name', async function () {
      const name = await adb.execEmuConsoleCommand(['avd', 'name']);
      assert.ok(name.length > 0);
    });

    it('should fail if the command is unknown', async function () {
      await assert.rejects(adb.execEmuConsoleCommand(['avd', 'namer']));
    });
  });

  describe('getEmuVersionInfo', function () {
    it('should get version info', async function () {
      const {revision, buildId} = await adb.getEmuVersionInfo();
      assert.ok((revision ?? '').length > 0);
      assert.strictEqual(typeof buildId, 'number');
      assert.strictEqual((buildId ?? 0) > 0, true);
    });
  });

  describe('sensorGet', function () {
    it('should read the three accelerometer axes', async function () {
      const values = await adb.sensorGet(adb.SENSORS.ACCELERATION);
      assert.strictEqual(values.length, 3);
    });
  });

  describe('shake', function () {
    it('should swing the accelerometer and restore its value at rest', async function () {
      const sensor = adb.SENSORS.ACCELERATION;
      const atRest = await adb.sensorGet(sensor);
      let isShaking = true;
      const shaking = adb.shake().finally(() => (isShaking = false));
      // A swing moves x (or y in landscape) 33 m/s^2 away from the value at rest
      const isSwung = (values: number[]) =>
        values.slice(0, 2).some((v, i) => Math.abs(Math.abs(v - atRest[i]) - 33) < 0.01);
      let sawSwing = false;
      while (isShaking && !sawSwing) {
        sawSwing = isSwung(await adb.sensorGet(sensor));
        if (!sawSwing) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      await shaking;
      assert.ok(sawSwing, 'no swing was seen during the shake');
      const restored = await adb.sensorGet(sensor);
      assert.ok(
        restored.every((v, i) => Math.abs(v - atRest[i]) < 0.001),
        `${restored.join(':')} after the shake, ${atRest.join(':')} before`,
      );
    });
  });

  describe('getEmuImageProperties', function () {
    it('should get emulator image properties', async function (ctx: TestContext) {
      if (process.env.CI) {
        return ctx.skip();
      }

      const name = await adb.execEmuConsoleCommand(['avd', 'name']);
      const {target} = await adb.getEmuImageProperties(name);
      const apiMatch = /\d+/.exec(target);
      assert.strictEqual(apiMatch && parseInt(apiMatch[0], 10) > 0, true);
    });
  });
});
