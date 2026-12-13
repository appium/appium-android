import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {ADB} from '../../lib/adb.js';
import {Logcat} from '../../lib/logcat.js';

describe('adb logcat wrappers', function () {
  let adb: ADB;
  let startCapture: sinon.SinonStub;
  let stopCapture: sinon.SinonStub;

  beforeEach(function () {
    adb = new ADB();
    startCapture = sinon.stub(Logcat.prototype, 'startCapture').resolves();
    stopCapture = sinon.stub(Logcat.prototype, 'stopCapture').resolves();
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('startLogcat', function () {
    it('starts the capture with the given options and remembers them', async function () {
      const opts = {format: 'brief', filterSpecs: ['*:v']};
      await adb.startLogcat(opts);
      assert.ok(adb.logcat instanceof Logcat);
      sinon.assert.calledOnceWithExactly(startCapture, opts);
      assert.deepStrictEqual(adb._logcatStartupParams, opts);
    });

    it('refuses to start the capture twice', async function () {
      await adb.startLogcat();
      await assert.rejects(adb.startLogcat(), /already started/);
      sinon.assert.calledOnce(startCapture);
    });
  });

  describe('stopLogcat', function () {
    it('stops the capture and forgets it', async function () {
      await adb.startLogcat();
      await adb.stopLogcat();
      sinon.assert.calledOnce(stopCapture);
      assert.strictEqual(adb.logcat, undefined);
    });

    it('forgets the capture even if it fails to stop', async function () {
      await adb.startLogcat();
      stopCapture.rejects(new Error('boom'));
      await assert.rejects(adb.stopLogcat(), /boom/);
      assert.strictEqual(adb.logcat, undefined);
    });

    it('is a no-op if the capture was not started', async function () {
      await adb.stopLogcat();
      sinon.assert.notCalled(stopCapture);
    });
  });

  describe('listeners and logs', function () {
    it('require a running capture', function () {
      assert.throws(() => adb.getLogcatLogs(), /logcat hasn't started/);
      assert.throws(() => adb.setLogcatListener(() => {}), /hasn't been started/);
      assert.throws(() => adb.removeLogcatListener(() => {}), /hasn't been started/);
    });

    it('add and remove the output listener of the running capture', async function () {
      await adb.startLogcat();
      const entries: unknown[] = [];
      const listener = (entry: unknown) => entries.push(entry);
      adb.setLogcatListener(listener);
      adb.logcat!.emit('output', 'a');
      adb.removeLogcatListener(listener);
      adb.logcat!.emit('output', 'b');
      assert.deepStrictEqual(entries, ['a']);
    });
  });
});
