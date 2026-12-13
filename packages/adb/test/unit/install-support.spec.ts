import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {ADB} from '../../lib/adb.js';

describe('install support', function () {
  let adb: ADB;

  beforeEach(function () {
    adb = new ADB();
  });

  afterEach(function () {
    // The help output is cached on the prototype
    delete (Object.getPrototypeOf(adb) as any)._helpOutput;
    sinon.restore();
  });

  describe('isStreamedInstallSupported', function () {
    it('requires the --streaming flag and the cmd feature', async function () {
      sinon.stub(adb, 'adbExec').resolves('install [-lrtsdg] [--streaming | --no-streaming]');
      sinon.stub(adb, 'listFeatures').resolves(['shell_v2', 'cmd']);
      assert.strictEqual(await adb.isStreamedInstallSupported(), true);
    });

    it('is not supported if adb has no --streaming flag', async function () {
      sinon.stub(adb, 'adbExec').resolves('install [-lrtsdg]');
      sinon.stub(adb, 'listFeatures').resolves(['cmd']);
      assert.strictEqual(await adb.isStreamedInstallSupported(), false);
    });

    it('is not supported if the device has no cmd feature', async function () {
      sinon.stub(adb, 'adbExec').resolves('install [--streaming]');
      sinon.stub(adb, 'listFeatures').resolves(['shell_v2']);
      assert.strictEqual(await adb.isStreamedInstallSupported(), false);
    });

    it('reads the adb help only once', async function () {
      const exec = sinon.stub(adb, 'adbExec').resolves('install [--streaming]');
      sinon.stub(adb, 'listFeatures').resolves(['cmd']);
      await adb.isStreamedInstallSupported();
      await adb.isStreamedInstallSupported();
      sinon.assert.calledOnceWithExactly(exec, ['help']);
    });
  });

  describe('isIncrementalInstallSupported', function () {
    const stubDevice = (version: string | null, features: string[]) => {
      sinon.stub(adb, 'getVersion').resolves((version ? {binary: {version, build: 1}} : {}) as any);
      sinon.stub(adb, 'listFeatures').resolves(features);
    };

    it('requires adb 30.0.1 or newer and the abb_exec feature', async function () {
      stubDevice('30.0.1', ['abb_exec']);
      assert.strictEqual(await adb.isIncrementalInstallSupported(), true);
    });

    it('is not supported by an older adb', async function () {
      stubDevice('30.0.0', ['abb_exec']);
      assert.strictEqual(await adb.isIncrementalInstallSupported(), false);
    });

    it('is not supported if the device has no abb_exec feature', async function () {
      stubDevice('36.0.0', ['cmd']);
      assert.strictEqual(await adb.isIncrementalInstallSupported(), false);
    });

    it('is not supported if the adb binary version is unknown', async function () {
      stubDevice(null, ['abb_exec']);
      assert.strictEqual(await adb.isIncrementalInstallSupported(), false);
    });
  });
});
