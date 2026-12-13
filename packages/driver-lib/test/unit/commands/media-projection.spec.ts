import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, beforeEach, afterEach} from 'node:test';
import type {TestContext} from 'node:test';

import * as support from '@appium/support';
import {ADB} from 'appium-adb';
import sinon from 'sinon';

import type * as MediaProjectionModule from '../../../lib/commands/media-projection.js';
import {AndroidDriver} from '../../../lib/driver.js';

const MEDIA_PROJECTION_PATH = '../../../lib/commands/media-projection.js';

let importCounter = 0;
function importFresh(specifier: string) {
  return import(`${specifier}?mock=${importCounter++}`);
}

const {default: _supportDefault, ...supportNamedExports} = support;

async function mockMediaProjection(
  t: TestContext,
  overrides: {toInMemoryBase64?: sinon.SinonStub; uploadFile?: sinon.SinonStub} = {},
) {
  t.mock.module('@appium/support', {
    namedExports: {
      ...supportNamedExports,
      util: overrides.toInMemoryBase64 ? {...support.util, toInMemoryBase64: overrides.toInMemoryBase64} : support.util,
      net: overrides.uploadFile ? {...support.net, uploadFile: overrides.uploadFile} : support.net,
    },
  });
  return (await importFresh(MEDIA_PROJECTION_PATH)) as typeof MediaProjectionModule;
}

describe('media projection recording', function () {
  let driver: AndroidDriver;
  let recorder: {
    start: sinon.SinonStub;
    isRunning: sinon.SinonStub;
    stop: sinon.SinonStub;
    pullRecent: sinon.SinonStub;
  };
  const sandbox = sinon.createSandbox();

  beforeEach(function () {
    driver = new AndroidDriver();
    driver.adb = new ADB();
    recorder = {
      start: sandbox.stub().resolves(true),
      isRunning: sandbox.stub().resolves(false),
      stop: sandbox.stub().resolves(true),
      pullRecent: sandbox.stub().resolves('/tmp/rec-dir/video.mp4'),
    };
    sandbox.stub(driver.settingsApp, 'makeMediaProjectionRecorder').returns(recorder as any);
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('rejects start, isRunning, and stop on API levels below 29', async function () {
    sandbox.stub(driver.adb, 'getApiLevel').resolves(28);

    await assert.rejects(driver.mobileStartMediaProjectionRecording(), /Minimum required API Level is 29/);
    await assert.rejects(driver.mobileIsMediaProjectionRecordingRunning(), /Minimum required API Level is 29/);
    await assert.rejects(driver.mobileStopMediaProjectionRecording(), /Minimum required API Level is 29/);
  });

  describe('mobileStartMediaProjectionRecording', function () {
    beforeEach(function () {
      sandbox.stub(driver.adb, 'getApiLevel').resolves(29);
    });

    it('appends .mp4 extension when missing and preserves existing .mp4 casing', async function () {
      assert.strictEqual(await driver.mobileStartMediaProjectionRecording('1280x720', 'low', 60, 'clip'), true);
      assert.deepStrictEqual(recorder.start.firstCall.args[0], {
        resolution: '1280x720',
        priority: 'low',
        maxDurationSec: 60,
        filename: 'clip.mp4',
      });

      recorder.start.resolves(false);
      assert.strictEqual(
        await driver.mobileStartMediaProjectionRecording(undefined, undefined, undefined, 'CLIP.MP4'),
        false,
      );
      assert.deepStrictEqual(recorder.start.secondCall.args[0], {
        resolution: undefined,
        priority: undefined,
        maxDurationSec: undefined,
        filename: 'CLIP.MP4',
      });
    });

    it('uses a formatted timestamp filename when none is provided', async function () {
      sandbox.useFakeTimers({now: new Date(2026, 5, 15, 10, 20, 30).getTime(), toFake: ['Date']});

      await driver.mobileStartMediaProjectionRecording();

      assert.strictEqual(recorder.start.firstCall.args[0].filename, '2026-06-15T10-20-30.mp4');
    });
  });

  describe('mobileIsMediaProjectionRecordingRunning', function () {
    beforeEach(function () {
      sandbox.stub(driver.adb, 'getApiLevel').resolves(30);
    });

    it('returns the recorder running status', async function () {
      recorder.isRunning.onFirstCall().resolves(true).onSecondCall().resolves(false);

      assert.strictEqual(await driver.mobileIsMediaProjectionRecordingRunning(), true);
      assert.strictEqual(await driver.mobileIsMediaProjectionRecordingRunning(), false);
    });
  });

  describe('mobileStopMediaProjectionRecording', function () {
    beforeEach(function () {
      sandbox.stub(driver.adb, 'getApiLevel').resolves(30);
    });

    it('rejects if no recent recording path is returned', async function () {
      recorder.stop.resolves(false);
      recorder.pullRecent.resolves(null);

      await assert.rejects(
        driver.mobileStopMediaProjectionRecording(),
        /No recent media projection recording have been found/,
      );
    });

    it('returns base64 media and cleans up the temp folder when remotePath is omitted', async function (t) {
      const localPath = '/tmp/rec-dir/video.mp4';
      const toInMemoryBase64 = sandbox.stub();
      toInMemoryBase64.withArgs(localPath).resolves(Buffer.from('bXA0'));
      const {mobileStopMediaProjectionRecording} = await mockMediaProjection(t, {toInMemoryBase64});
      sandbox
        .stub(support.fs, 'stat')
        .withArgs(localPath)
        .resolves({size: 1024} as any);
      const rimrafStub = sandbox.stub(support.fs, 'rimraf').resolves();

      const result = await mobileStopMediaProjectionRecording.call(driver);

      assert.strictEqual(result, 'bXA0');
      assert.strictEqual(rimrafStub.calledOnceWithExactly(path.dirname(localPath)), true);
    });

    it('uploads media with options and omits auth unless both user and pass are given', async function (t) {
      const localPath = '/tmp/rec-dir/video.mp4';
      const uploadFile = sandbox.stub().resolves();
      const {mobileStopMediaProjectionRecording} = await mockMediaProjection(t, {uploadFile});
      const rimrafStub = sandbox.stub(support.fs, 'rimraf').resolves();

      const res1 = await mobileStopMediaProjectionRecording.call(
        driver,
        'https://example.com/upload',
        'alice',
        'secret',
        'POST',
        {'x-custom': '1'},
        'video',
        {tag: 'run1'},
        9000,
      );
      assert.strictEqual(res1, '');
      assert.deepStrictEqual(uploadFile.firstCall.args, [
        localPath,
        'https://example.com/upload',
        {
          method: 'POST',
          headers: {'x-custom': '1'},
          fileFieldName: 'video',
          formFields: {tag: 'run1'},
          timeout: 9000,
          auth: {user: 'alice', pass: 'secret'},
        },
      ]);

      const res2 = await mobileStopMediaProjectionRecording.call(driver, 'https://example.com/upload', 'alice');
      assert.strictEqual(res2, '');
      assert.deepStrictEqual(uploadFile.secondCall.args, [
        localPath,
        'https://example.com/upload',
        {
          method: 'PUT',
          headers: undefined,
          fileFieldName: undefined,
          formFields: undefined,
          timeout: undefined,
        },
      ]);
      assert.strictEqual(rimrafStub.callCount, 2);
    });

    it('cleans up the temp directory even when reading or uploading fails', async function (t) {
      const localPath = '/tmp/rec-dir/video.mp4';
      const uploadFile = sandbox.stub().rejects(new Error('upload failed'));
      const toInMemoryBase64 = sandbox.stub();
      toInMemoryBase64.withArgs(localPath).rejects(new Error('read failed'));
      const {mobileStopMediaProjectionRecording} = await mockMediaProjection(t, {uploadFile, toInMemoryBase64});
      sandbox
        .stub(support.fs, 'stat')
        .withArgs(localPath)
        .resolves({size: 1024} as any);
      const rimrafStub = sandbox.stub(support.fs, 'rimraf').resolves();

      await assert.rejects(
        mobileStopMediaProjectionRecording.call(driver, 'https://example.com/upload'),
        /upload failed/,
      );
      await assert.rejects(mobileStopMediaProjectionRecording.call(driver), /read failed/);
      assert.strictEqual(rimrafStub.callCount, 2);
      assert.strictEqual(rimrafStub.alwaysCalledWithExactly(path.dirname(localPath)), true);
    });
  });
});
