import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, beforeEach, afterEach} from 'node:test';
import type {TestContext} from 'node:test';

import * as support from '@appium/support';
import {ADB} from 'appium-adb';
import sinon from 'sinon';

import type * as MediaProjectionModule from '../../../lib/commands/media-projection.js';
import {AndroidDriver} from '../../../lib/driver.js';
import {importFresh, mockModule} from '../mock-module-helper.js';

const MEDIA_PROJECTION_PATH = '../../../lib/commands/media-projection.js';

const {default: _supportDefault, ...supportNamedExports} = support;

async function mockMediaProjection(
  t: TestContext,
  overrides: {toInMemoryBase64?: sinon.SinonStub; uploadFile?: sinon.SinonStub} = {},
) {
  mockModule(t, '@appium/support', {
    ...supportNamedExports,
    util: overrides.toInMemoryBase64 ? {...support.util, toInMemoryBase64: overrides.toInMemoryBase64} : support.util,
    net: overrides.uploadFile ? {...support.net, uploadFile: overrides.uploadFile} : support.net,
  });
  return await importFresh<typeof MediaProjectionModule>(MEDIA_PROJECTION_PATH, import.meta.url);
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

  describe('session teardown', function () {
    let remove: sinon.SinonStub;
    let list: sinon.SinonStub;
    const filename = '.my recording.mp4';
    const root = '/storage/emulated/0/Android/data/io.appium.settings/files';
    const startRecording = () => driver.mobileStartMediaProjectionRecording(undefined, undefined, undefined, filename);

    beforeEach(function () {
      const shell = sandbox.stub(driver.adb, 'shell');
      list = shell.withArgs(sinon.match.array.startsWith(['find'])).resolves(`${root}/${filename}\0`);
      remove = shell.withArgs(sinon.match.array.startsWith(['rm'])).resolves('');
      driver.sessionId = 'test-session';
      sandbox.stub(driver.adb, 'getApiLevel').resolves(29);
      sandbox.stub(driver.adb, 'stopLogcat').resolves();
    });

    for (const running of [true, false]) {
      it(`discards a ${running ? 'running' : 'finished'} recording without pulling it`, async function () {
        recorder.stop.resolves(running);
        await startRecording();
        await driver.deleteSession();

        sinon.assert.callOrder(recorder.stop, remove);
        sinon.assert.calledOnceWithExactly(remove, ['rm', '-f', `${root}/${filename}`], {quoteArgs: true});
        sinon.assert.notCalled(recorder.pullRecent);
      });
    }

    it('leaves an existing recording alone if the session did not start it', async function () {
      recorder.start.resolves(false);
      await startRecording();
      await driver.deleteSession();

      sinon.assert.notCalled(recorder.stop);
      sinon.assert.notCalled(remove);
    });

    it('leaves a replacement recording alone', async function () {
      await startRecording();
      list.resolves(`${root}/replacement.mp4\0`);
      await driver.deleteSession();

      sinon.assert.notCalled(recorder.stop);
      sinon.assert.notCalled(remove);
    });

    it('rejects filenames outside the recording directory', async function () {
      await assert.rejects(
        driver.mobileStartMediaProjectionRecording(undefined, undefined, undefined, '../other.mp4'),
        /path separator/,
      );
      sinon.assert.notCalled(recorder.start);
    });

    it('retains ownership when a second start returns false', async function () {
      await startRecording();
      recorder.start.resolves(false);
      await startRecording();
      await driver.deleteSession();

      sinon.assert.calledOnce(remove);
    });

    it('waits for a pending start before discarding the recording', async function () {
      const started = Promise.withResolvers<boolean>();
      const starting = Promise.withResolvers<void>();
      recorder.start.callsFake(() => {
        starting.resolve();
        return started.promise;
      });
      const start = startRecording();
      await starting.promise;
      const deletion = driver.deleteSession();
      await new Promise<void>((resolve) => setImmediate(resolve));
      sinon.assert.notCalled(recorder.stop);
      started.resolve(true);
      await Promise.all([start, deletion]);

      sinon.assert.calledOnce(remove);
    });

    it('warns and leaves the file intact if the recorder cannot stop', async function () {
      const warn = sandbox.spy(driver.log, 'warn');
      recorder.stop.rejects(new Error('stop timed out'));
      await startRecording();
      await driver.deleteSession();

      sinon.assert.calledWithMatch(warn, /stop timed out/);
      sinon.assert.notCalled(remove);
    });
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
