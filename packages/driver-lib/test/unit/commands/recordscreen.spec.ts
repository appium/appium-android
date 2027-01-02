import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {describe, it, beforeEach, afterEach} from 'node:test';
import {setImmediate} from 'node:timers/promises';

import * as support from '@appium/support';
import {ADB} from 'appium-adb';
import sinon from 'sinon';
import * as teenProcess from 'teen_process';
import type {SubProcess} from 'teen_process';

import type * as RecordScreen from '../../../lib/commands/recordscreen.js';
import {AndroidDriver} from '../../../lib/driver.js';
import {importFresh, mockModule} from '../mock-module-helper.js';

const {default: _supportDefault, ...supportNamedExports} = support;

describe('recording the screen', {timeout: 60000}, function () {
  let driver: AndroidDriver;
  let adb: ADB;
  const sandbox = sinon.createSandbox();

  beforeEach(function () {
    driver = new AndroidDriver();
    adb = new ADB();
    driver.adb = adb;
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('basic', function () {
    it('should fail to recording the screen on an older emulator', async function () {
      sandbox.stub(driver, 'isEmulator').returns(true);
      sandbox.stub(adb, 'getApiLevel').resolves(26);

      await assert.rejects(driver.startRecordingScreen(), /Screen recording does not work on emulators/);
    });

    it('should end a session without a recording without calling the device shell', async function () {
      const shell = sandbox.stub(adb, 'shell').resolves('');
      const getProcessIds = sandbox.stub(adb, 'getProcessIdsByName').resolves([]);
      sandbox.stub(adb, 'stopLogcat').resolves();

      await driver.deleteSession();

      sinon.assert.notCalled(getProcessIds);
      sinon.assert.notCalled(shell);
    });
  });

  describe('after a failed start', function () {
    let processes: FakeScreenRecord[];
    let fileExists: sinon.SinonStub;
    let shell: sinon.SinonStub;
    let rimraf: sinon.SinonStub;

    beforeEach(function () {
      processes = [];
      rimraf = sandbox.stub(adb, 'rimraf').resolves();
      sandbox.stub(driver, 'isEmulator').returns(false);
      sandbox.stub(adb, 'getApiLevel').resolves(34);
      sandbox.stub(adb, 'getProcessIdsByName').callsFake(async () => (processes.some((p) => p.isOnDevice) ? [42] : []));
      shell = sandbox.stub(adb, 'shell');
      shell.withArgs(sinon.match.array.startsWith(['kill'])).callsFake(async () => {
        for (const proc of processes) {
          proc.isOnDevice = false;
        }
        return '';
      });
      sandbox.stub(adb, 'screenrecord').callsFake(() => {
        const proc = new FakeScreenRecord();
        processes.push(proc);
        return proc as unknown as SubProcess;
      });
      // an error ends the wait for the file at once, so the tests do not have to wait for the timeout
      fileExists = sandbox.stub(adb, 'fileExists').rejects(new Error('no file'));
    });

    it('should be able to start a new recording', async function () {
      await assert.rejects(driver.startRecordingScreen({videoSize: 'invalid'}), /does not exist after/);

      fileExists.resolves(true);
      assert.equal(await driver.startRecordingScreen(), '');
      assert.equal(driver._screenRecordingProperties?.records.length, 1);
    });

    it('should have nothing to stop', async function () {
      const warn = sandbox.stub(driver.log, 'warn');
      await assert.rejects(driver.startRecordingScreen(), /does not exist after/);

      sinon.assert.notCalled(warn);
      assert.equal(await driver.stopRecordingScreen(), '');
    });

    it('should warn if validation fails after stopping a previous recording', async function () {
      sandbox.stub(driver, 'stopRecordingScreen').resolves('previousVideo');
      const warn = sandbox.stub(driver.log, 'warn');

      await assert.rejects(driver.startRecordingScreen({timeLimit: 0}), /timeLimit/);

      sinon.assert.calledOnceWithExactly(warn, sinon.match(/previous screen recording was discarded/));
    });

    it('should not warn if the previous recording was uploaded', async function () {
      sandbox.stub(driver, 'stopRecordingScreen').resolves('');
      const warn = sandbox.stub(driver.log, 'warn');

      await assert.rejects(
        driver.startRecordingScreen({remotePath: 'https://example.com/video.mp4'}),
        /does not exist after/,
      );

      sinon.assert.notCalled(warn);
    });

    it('should return the previous recording without warning when the new recording starts', async function () {
      sandbox.stub(driver, 'stopRecordingScreen').resolves('previousVideo');
      const warn = sandbox.stub(driver.log, 'warn');
      fileExists.resolves(true);

      assert.equal(await driver.startRecordingScreen(), 'previousVideo');
      sinon.assert.notCalled(warn);
    });

    it('should not leave the recording process running', async function () {
      await assert.rejects(driver.startRecordingScreen(), /does not exist after/);

      assert.equal(processes.length, 1);
      assert.equal(processes[0].isOnDevice, false);
      assert.equal(processes[0].isRunning, false);
    });

    it('should not start the next chunk when the process ends', async function () {
      await assert.rejects(driver.startRecordingScreen(), /does not exist after/);

      processes[0].emit('end');
      assert.equal(processes.length, 1);
    });

    it('should not start the next chunk if the process ends during the start', async function () {
      fileExists.callsFake(async () => {
        processes[0].end();
        throw new Error('no file');
      });
      await assert.rejects(driver.startRecordingScreen({videoSize: 'invalid'}), /does not exist after/);

      assert.equal(processes.length, 1);
    });

    it('should fail if the process dies after its file is created', async function () {
      sandbox.stub(driver, 'stopRecordingScreen').resolves('previousVideo');
      const warn = sandbox.stub(driver.log, 'warn');
      fileExists.callsFake(async () => {
        processes[0].die();
        return true;
      });
      await assert.rejects(driver.startRecordingScreen({videoSize: '10000x10000'}), /has unexpectedly ended/);

      sinon.assert.calledOnceWithExactly(warn, sinon.match(/previous screen recording was discarded/));
      assert.equal(processes.length, 1);
      assert.equal(driver._screenRecordingProperties, undefined);
    });

    it('should not wait for the file if the process dies', async function () {
      fileExists.callsFake(async () => {
        processes[0].die();
        return false;
      });
      await assert.rejects(driver.startRecordingScreen({videoSize: 'invalid'}), /has unexpectedly ended/);

      assert.equal(fileExists.callCount, 1);
    });

    it('should delete the file from the device', async function () {
      await assert.rejects(driver.startRecordingScreen(), /does not exist after/);

      assert.deepEqual(rimraf.args, [[fileExists.firstCall.args[0]]]);
    });

    it('should stop the local process if the one on the device cannot be stopped', async function () {
      shell.withArgs(sinon.match.array.startsWith(['kill'])).rejects(new Error('device offline'));
      await assert.rejects(driver.startRecordingScreen(), /does not exist after/);

      assert.equal(processes[0].isRunning, false);
      assert.equal(driver._screenRecordingProperties, undefined);
    });

    it('should throw the original error if the whole cleanup fails', async function () {
      shell.withArgs(sinon.match.array.startsWith(['kill'])).rejects(new Error('device offline'));
      const stop = sandbox.stub(FakeScreenRecord.prototype, 'stop').rejects(new Error('cannot stop'));
      rimraf.rejects(new Error('cannot delete'));
      await assert.rejects(driver.startRecordingScreen(), /does not exist after/);

      assert.equal(stop.calledOnce, true);
      assert.equal(rimraf.calledOnce, true);
      assert.equal(driver._screenRecordingProperties, undefined);
    });
  });

  describe('recording chunks', function () {
    let processes: FakeScreenRecord[];
    let fileExists: sinon.SinonStub;
    let getProcessIds: sinon.SinonStub;

    beforeEach(function () {
      processes = [];
      sandbox.stub(driver, 'isEmulator').returns(false);
      sandbox.stub(adb, 'getApiLevel').resolves(34);
      getProcessIds = sandbox.stub(adb, 'getProcessIdsByName').resolves([]);
      sandbox.stub(adb, 'screenrecord').callsFake(() => {
        const proc = new FakeScreenRecord();
        processes.push(proc);
        return proc as unknown as SubProcess;
      });
      fileExists = sandbox.stub(adb, 'fileExists').resolves(true);
    });

    it('should start the next chunk when the previous one ends', async function () {
      await driver.startRecordingScreen();
      assert.equal(processes.length, 1);

      processes[0].end();
      assert.equal(processes.length, 2);
    });

    it('should start the next chunk if the previous one ends before its file is found', async function () {
      fileExists.onFirstCall().callsFake(async () => {
        processes[0].end();
        assert.equal(processes.length, 1);
        return true;
      });
      await driver.startRecordingScreen();

      assert.equal(processes.length, 2);
    });

    it('should only clean up the failed chunk if a following one does not start', async function () {
      const shell = sandbox.stub(adb, 'shell').resolves('');
      const removed = Promise.withResolvers<void>();
      const rimraf = sandbox.stub(adb, 'rimraf').callsFake(async () => removed.resolve());
      await driver.startRecordingScreen();
      const {records} = driver._screenRecordingProperties!;
      const [firstRecord] = records;

      fileExists.rejects(new Error('device offline'));
      processes[0].end();
      await removed.promise;

      assert.equal(processes.length, 2);
      assert.equal(processes[1].isRunning, false);
      assert.deepEqual(rimraf.args, [[fileExists.lastCall.args[0]]]);
      assert.deepEqual(records, [firstRecord]);
      assert.equal(shell.called, false);
    });

    describe('recordings on the device', function () {
      const options = {remotePath: 'https://example.com/video.mp4'};
      const uploadError = new Error('upload rejected');
      let deviceFiles: Set<string>;
      let upload: sinon.SinonStub;
      let encode: sinon.SinonStub;
      let pull: sinon.SinonStub;
      let shell: sinon.SinonStub;
      let warn: sinon.SinonStub;
      let firstChunk: string;

      beforeEach(async function (t) {
        assert.ok('mock' in t);
        upload = sandbox.stub().resolves();
        encode = sandbox.stub().callsFake(support.util.toInMemoryBase64);
        mockModule(t, '@appium/support', {
          ...supportNamedExports,
          net: {...support.net, uploadFile: upload},
          util: {...support.util, toInMemoryBase64: encode},
        });
        sandbox.stub(support.fs, 'which').resolves('ffmpeg');
        mockModule(t, 'teen_process', {
          ...teenProcess,
          exec: async (_cmd: string, args: string[]) => {
            const config = await support.fs.readFile(args[args.indexOf('-i') + 1], 'utf8');
            const chunks = Array.from(config.matchAll(/^file '(.*)'$/gm), ([, file]) => support.fs.readFile(file));
            await support.fs.writeFile(args.at(-1)!, Buffer.concat(await Promise.all(chunks)));
          },
        });
        const {stopRecordingScreen} = await importFresh<typeof RecordScreen>(
          '../../../lib/commands/recordscreen.js',
          import.meta.url,
        );
        driver.stopRecordingScreen = stopRecordingScreen;

        deviceFiles = new Set();
        pull = sandbox.stub(adb, 'pull').callsFake(async (src, dst) => {
          assert.ok(deviceFiles.has(src), `${src} does not exist`);
          await support.fs.writeFile(dst, src);
        });
        shell = sandbox.stub(adb, 'shell').callsFake(async (cmd) => {
          const files = (cmd as string[]).filter((arg) => arg.endsWith('.mp4'));
          if (cmd[0] === 'rm') {
            files.forEach((file) => deviceFiles.delete(file));
            return '';
          }
          return files.filter((file) => !deviceFiles.has(file)).join('\n');
        });
        warn = sandbox.stub(driver.log, 'warn');

        await driver.startRecordingScreen();
        firstChunk = fileExists.firstCall.args[0];
        deviceFiles.add(firstChunk);
      });

      function toBase64(...chunks: string[]): string {
        return Buffer.from(chunks.join('')).toString('base64');
      }

      async function startSecondChunk(): Promise<string> {
        processes[0].end();
        await setImmediate();
        const secondChunk = fileExists.secondCall.args[0];
        deviceFiles.add(secondChunk);
        return secondChunk;
      }

      it('should keep the recording on the device until an upload succeeds', async function () {
        upload.onFirstCall().rejects(uploadError);
        await assert.rejects(driver.stopRecordingScreen(options), (err) => err === uploadError);
        assert.deepEqual([...deviceFiles], [firstChunk]);
        sinon.assert.calledOnceWithExactly(warn, sinon.match(/kept.*retrieve/));

        assert.equal(await driver.stopRecordingScreen(options), '');
        assert.equal(deviceFiles.size, 0);
        assert.equal(await driver.stopRecordingScreen(options), '');
        sinon.assert.calledTwice(upload);
      });

      it('should return the recording after a rejected upload', async function () {
        upload.rejects(uploadError);
        await assert.rejects(driver.stopRecordingScreen(options), (err) => err === uploadError);
        assert.equal(await driver.stopRecordingScreen(), Buffer.from(firstChunk).toString('base64'));
      });

      it('should upload a recording that is too large for Base64', async function () {
        encode.rejects(new Error('too large'));
        await assert.rejects(driver.stopRecordingScreen(), /too large/);
        assert.equal(await driver.stopRecordingScreen(options), '');
        sinon.assert.calledOnce(upload);
      });

      it('should deliver all chunks after the connection was lost during a pull', async function () {
        const secondChunk = await startSecondChunk();
        pull.onSecondCall().rejects(new Error('device offline'));
        shell.onFirstCall().rejects(new Error('device offline'));
        await assert.rejects(driver.stopRecordingScreen(), /device offline/);
        sinon.assert.calledWith(warn, sinon.match(/cannot check.*device offline/i));

        assert.equal(await driver.stopRecordingScreen(), Buffer.from(firstChunk + secondChunk).toString('base64'));
        assert.equal(deviceFiles.size, 0);
      });

      it('should skip the chunks that are missing on the device', async function () {
        const secondChunk = await startSecondChunk();
        deviceFiles.delete(firstChunk);
        await assert.rejects(driver.stopRecordingScreen(), /does not exist/);
        sinon.assert.calledWith(warn, sinon.match(/missing/).and(sinon.match(firstChunk)));
        assert.equal(await driver.stopRecordingScreen(), Buffer.from(secondChunk).toString('base64'));
      });

      it('should forget the recording if all chunks are missing on the device', async function () {
        deviceFiles.clear();
        await assert.rejects(driver.stopRecordingScreen(), /does not exist/);
        assert.equal(await driver.stopRecordingScreen(), '');
        sinon.assert.calledOnceWithExactly(warn, sinon.match(/missing/).and(sinon.match(firstChunk)));
      });

      it('should keep a chunk that appears while the delivery fails', async function () {
        const fileCheck = Promise.withResolvers<boolean>();
        fileExists.onSecondCall().returns(fileCheck.promise);
        const secondChunk = await startSecondChunk();
        const pullError = new Error('connection lost');
        pull.onFirstCall().rejects(pullError);
        await assert.rejects(driver.stopRecordingScreen(options), (err) => err === pullError);

        fileCheck.resolve(true);
        await setImmediate();
        assert.equal(await driver.stopRecordingScreen(), Buffer.from(firstChunk + secondChunk).toString('base64'));
      });

      it('should not upload the recording again if it cannot be deleted', async function () {
        shell.onFirstCall().rejects(new Error('cannot delete'));
        assert.equal(await driver.stopRecordingScreen(options), '');
        sinon.assert.calledOnceWithExactly(warn, sinon.match(/cannot delete/));
        assert.equal(await driver.stopRecordingScreen(options), '');
        sinon.assert.calledOnce(upload);
      });

      it('should return the recording if the temporary folder cannot be deleted', async function () {
        sandbox.stub(support.fs, 'rimraf').rejects(new Error('folder is busy'));
        assert.equal(await driver.stopRecordingScreen(), Buffer.from(firstChunk).toString('base64'));
        sinon.assert.calledOnceWithExactly(warn, sinon.match(/folder is busy/));
      });

      it('should discard the kept recording when starting another one', async function () {
        upload.rejects(uploadError);
        await assert.rejects(driver.stopRecordingScreen(options), (err) => err === uploadError);
        const stop = sandbox.spy(driver, 'stopRecordingScreen');
        warn.resetHistory();

        assert.equal(await driver.startRecordingScreen(), '');
        assert.equal(processes.length, 2);
        assert.equal(deviceFiles.has(firstChunk), false);
        sinon.assert.notCalled(stop);
        sinon.assert.calledOnce(pull);
        sinon.assert.calledOnce(upload);
        sinon.assert.calledOnceWithExactly(warn, sinon.match(/could not be delivered.*discard/));
      });

      it('should propagate a delivery failure when starting over an active recording', async function () {
        upload.rejects(uploadError);
        await assert.rejects(driver.startRecordingScreen(options), (err) => err === uploadError);
        assert.equal(processes.length, 1);
        assert.equal(deviceFiles.has(firstChunk), true);
      });

      it('should discard the kept recording on forceRestart', async function () {
        upload.rejects(uploadError);
        await assert.rejects(driver.stopRecordingScreen(options), (err) => err === uploadError);
        assert.equal(await driver.startRecordingScreen({forceRestart: true}), '');
        assert.equal(deviceFiles.size, 0);
        assert.equal(processes.length, 2);
      });

      it('should not delete the chunks while another call still pulls them', async function () {
        const secondChunk = await startSecondChunk();
        const firstPull = Promise.withResolvers<void>();
        const firstPullStarted = Promise.withResolvers<void>();
        pull.onFirstCall().callsFake(async (src, dst) => {
          firstPullStarted.resolve();
          await firstPull.promise;
          await support.fs.writeFile(dst, src);
        });
        const slow = driver.stopRecordingScreen();
        await firstPullStarted.promise;
        const expected = toBase64(firstChunk, secondChunk);
        assert.equal(await driver.stopRecordingScreen(), expected);
        assert.deepEqual([...deviceFiles], [firstChunk, secondChunk]);

        firstPull.resolve();
        assert.equal(await slow, expected);
        assert.equal(deviceFiles.size, 0);
      });

      it('should not discard a recording that is started during the upload of the previous one', async function () {
        const uploading = Promise.withResolvers<void>();
        const uploadStarted = Promise.withResolvers<void>();
        upload.callsFake(async () => {
          uploadStarted.resolve();
          await uploading.promise;
        });
        const stopped = driver.stopRecordingScreen(options);
        await uploadStarted.promise;
        await driver.startRecordingScreen({forceRestart: true});
        const nextRecording = driver._screenRecordingProperties;
        uploading.resolve();
        await stopped;

        assert.ok(nextRecording);
        assert.equal(driver._screenRecordingProperties, nextRecording);
        assert.equal(processes[1].isRunning, true);
      });

      it('should not affect a new recording if a failed stop of the previous one ends later', async function () {
        const fileCheck = Promise.withResolvers<string>();
        const fileCheckStarted = Promise.withResolvers<void>();
        const checkFiles = shell.withArgs(sinon.match.array.startsWith(['sh', '-c']));
        checkFiles.resolves(firstChunk);
        checkFiles.onFirstCall().callsFake(async () => {
          fileCheckStarted.resolve();
          return await fileCheck.promise;
        });
        deviceFiles.clear();
        const slow = assert.rejects(driver.stopRecordingScreen(), /does not exist/);
        await fileCheckStarted.promise;
        await assert.rejects(driver.stopRecordingScreen());
        await driver.startRecordingScreen({forceRestart: true});
        const nextRecording = driver._screenRecordingProperties;
        fileCheck.resolve(firstChunk);
        await slow;

        assert.ok(nextRecording);
        assert.equal(driver._screenRecordingProperties, nextRecording);
      });

      it('should not affect a new recording if the start it has replaced fails later', async function () {
        const fileCheck = Promise.withResolvers<boolean>();
        fileExists.onSecondCall().returns(fileCheck.promise);
        const replaced = assert.rejects(driver.startRecordingScreen({forceRestart: true}));
        await setImmediate();
        processes[1].die();
        await driver.startRecordingScreen({forceRestart: true});
        const nextRecording = driver._screenRecordingProperties;
        getProcessIds.resetHistory();
        fileCheck.resolve(true);
        await replaced;

        assert.ok(nextRecording);
        assert.equal(driver._screenRecordingProperties, nextRecording);
        assert.equal(processes[2].isRunning, true);
        sinon.assert.notCalled(getProcessIds);
      });

      describe('when the session ends', function () {
        beforeEach(function () {
          sandbox.stub(adb, 'stopLogcat').resolves();
          getProcessIds.callsFake(async () => (processes.some((proc) => proc.isOnDevice) ? [42] : []));
          endOnKill('die');
        });

        function endOnKill(event: 'end' | 'die'): void {
          shell.withArgs(sinon.match.array.startsWith(['kill'])).callsFake(async () => {
            processes.filter((proc) => proc.isOnDevice).forEach((proc) => proc[event]());
            return '';
          });
        }

        async function startNextSessionRecorder(): Promise<FakeScreenRecord> {
          const recorder = new FakeScreenRecord();
          await recorder.start();
          processes.push(recorder);
          return recorder;
        }

        it('should continue the recording if it cannot be replaced', async function () {
          getProcessIds.resetHistory();
          getProcessIds.onFirstCall().rejects(new Error('device offline'));
          await assert.rejects(driver.startRecordingScreen({forceRestart: true}), /device offline/);
          processes[0].end();
          assert.equal(processes.length, 2);
        });

        it('should delete a kept recording', async function () {
          upload.rejects(uploadError);
          await assert.rejects(driver.stopRecordingScreen(options), (err) => err === uploadError);
          getProcessIds.resetHistory();
          await driver.deleteSession();
          assert.equal(deviceFiles.size, 0);
          sinon.assert.notCalled(getProcessIds);
        });

        it('should stop an active recording and delete all its chunks', async function () {
          await startSecondChunk();
          const proc = processes[1];
          await driver.deleteSession();

          assert.equal(proc.isOnDevice, false);
          assert.equal(proc.isRunning, false);
          assert.equal(deviceFiles.size, 0);
          proc.end();
          assert.equal(processes.length, 2);
        });

        it('should not stop other recorders if the recording has already reached its time limit', async function () {
          const {timer} = driver._screenRecordingProperties!;
          const duration = timer.getDuration();
          sandbox.stub(duration, 'asSeconds').get(() => 180);
          sandbox.stub(timer, 'getDuration').returns(duration);
          processes[0].end();
          assert.equal(processes.length, 1);
          const otherRecorder = await startNextSessionRecorder();
          await driver.deleteSession();

          assert.equal(deviceFiles.size, 0);
          assert.equal(otherRecorder.isOnDevice, true);
        });

        it('should stop the recorder if the local process has lost the connection to it', async function () {
          const [proc] = processes;
          proc.isRunning = false;
          proc.emit('die', 1, null);
          await driver.deleteSession();
          assert.equal(proc.isOnDevice, false);
        });

        it('should stop the local process and delete its file if the device kill fails', async function () {
          shell.withArgs(sinon.match.array.startsWith(['kill'])).rejects(new Error('device offline'));
          await driver.deleteSession();

          sinon.assert.calledWith(warn, sinon.match(/device offline/));
          assert.equal(processes[0].isRunning, false);
          assert.equal(deviceFiles.size, 0);
        });

        for (const exit of ['end', 'die'] as const) {
          it(`should delete a chunk whose file check is still pending if its process emits '${exit}'`, async function () {
            endOnKill(exit);
            const fileCheck = Promise.withResolvers<boolean>();
            fileExists.onSecondCall().returns(fileCheck.promise);
            await startSecondChunk();
            await driver.deleteSession();
            assert.equal(deviceFiles.size, 0);

            fileCheck.resolve(true);
            await setImmediate();
            assert.equal(processes[1].isRunning, false);
            assert.equal(processes.length, 2);
          });
        }

        it('should delete a chunk whose file appears after the session has ended', async function () {
          endOnKill('end');
          const logError = sandbox.stub(driver.log, 'error');
          const fileCheck = Promise.withResolvers<boolean>();
          fileExists.onSecondCall().returns(fileCheck.promise);
          const secondChunk = await startSecondChunk();
          deviceFiles.delete(secondChunk);
          await driver.deleteSession();

          deviceFiles.add(secondChunk);
          fileCheck.resolve(true);
          await setImmediate();
          assert.equal(deviceFiles.size, 0);
          sinon.assert.notCalled(logError);
        });

        for (const action of ['the session ends', 'the recording is replaced']) {
          it(`should delete a chunk whose file is created after its cleanup while ${action}`, async function () {
            const fileCheck = Promise.withResolvers<boolean>();
            fileExists.onSecondCall().returns(fileCheck.promise);
            const secondChunk = await startSecondChunk();
            deviceFiles.delete(secondChunk);
            const lookup = Promise.withResolvers<number[]>();
            getProcessIds.resetHistory();
            getProcessIds.onFirstCall().returns(lookup.promise);
            const rimraf = sandbox.stub(adb, 'rimraf').resolves();
            const isReplaced = action === 'the recording is replaced';
            if (isReplaced) {
              // The recorder of the second chunk is not on the device yet
              getProcessIds.onFirstCall().resolves([]);
              getProcessIds.onSecondCall().returns(lookup.promise);
            }
            const finished = isReplaced ? driver.startRecordingScreen({forceRestart: true}) : driver.deleteSession();
            await setImmediate();
            fileCheck.reject(new Error('no file'));
            await setImmediate();
            sinon.assert.calledOnceWithExactly(rimraf, secondChunk);
            deviceFiles.add(secondChunk);
            lookup.resolve([42]);

            await finished;
            assert.equal(deviceFiles.size, 0);
          });
        }

        describe('if the recorder is found on the device only after the local process is stopped', function () {
          beforeEach(function () {
            driver.sessionId = 'session';
            getProcessIds.callsFake(async () => (processes.some((p) => p.isOnDevice && !p.isRunning) ? [42] : []));
          });

          it('should stop the recorder before the recording is pulled', async function () {
            pull.callsFake(async (src, dst) => {
              assert.equal(processes[0].isOnDevice, false);
              await support.fs.writeFile(dst, src);
            });
            assert.equal(await driver.stopRecordingScreen(), toBase64(firstChunk));
            sinon.assert.neverCalledWith(shell, sinon.match.array.startsWith(['kill', '-15']));
          });

          it('should stop the recorder before the session ends', async function () {
            await driver.deleteSession();
            assert.equal(processes[0].isOnDevice, false);
          });

          it('should stop the recorder before the recording is replaced', async function () {
            const {_screenRecordingProperties: previousRecording} = driver;
            getProcessIds.callsFake(async () => {
              // Otherwise the session could end without waiting for the recorder
              assert.equal(driver._screenRecordingProperties, previousRecording);
              return processes[0].isOnDevice && !processes[0].isRunning ? [42] : [];
            });
            await driver.startRecordingScreen({forceRestart: true});

            assert.equal(processes[0].isOnDevice, false);
            assert.equal(processes[1].isOnDevice, true);
            sinon.assert.neverCalledWith(warn, sinon.match(/strictly equal/));
          });

          it('should not start the next chunk while the recording is being replaced', async function () {
            getProcessIds.resetHistory();
            getProcessIds.onSecondCall().callsFake(async () => {
              processes[0].end();
              return [];
            });
            await driver.startRecordingScreen({forceRestart: true});
            assert.equal(processes.length, 2);
          });

          it('should stop the recorder if the session ends while it is being replaced', async function () {
            const lookup = Promise.withResolvers<number[]>();
            const lookupStarted = Promise.withResolvers<void>();
            getProcessIds.resetHistory();
            getProcessIds.onSecondCall().callsFake(async () => {
              lookupStarted.resolve();
              return await lookup.promise;
            });
            const started = assert.rejects(driver.startRecordingScreen({forceRestart: true}), /session has ended/);
            await lookupStarted.promise;
            await driver.deleteSession();
            assert.equal(processes[0].isOnDevice, false);

            const nextSessionRecorder = await startNextSessionRecorder();
            lookup.resolve([42]);
            await started;
            assert.equal(nextSessionRecorder.isOnDevice, true);
            assert.equal(deviceFiles.size, 0);
          });
        });

        describe('while the recorders on the device are being looked up', function () {
          let lookup: PromiseWithResolvers<number[]>;
          let lookupStarted: PromiseWithResolvers<void>;

          beforeEach(function () {
            driver.sessionId = 'session';
            lookup = Promise.withResolvers();
            lookupStarted = Promise.withResolvers();
          });

          function holdNextLookup(): void {
            getProcessIds.resetHistory();
            getProcessIds.onFirstCall().callsFake(async () => {
              lookupStarted.resolve();
              return await lookup.promise;
            });
          }

          async function verifyNextRecorderIsNotKilled(): Promise<void> {
            await lookupStarted.promise;
            await driver.deleteSession();
            const nextSessionRecorder = await startNextSessionRecorder();
            lookup.resolve([42]);
            await setImmediate();
            assert.equal(nextSessionRecorder.isOnDevice, true);
            // Otherwise the call would wait until there are no recorders on the device
            nextSessionRecorder.die();
          }

          it('should not kill the next recorder if there was nothing to stop', async function () {
            await driver.stopRecordingScreen();
            holdNextLookup();
            const stopped = driver.stopRecordingScreen();
            await verifyNextRecorderIsNotKilled();
            assert.equal(await stopped, '');
          });

          for (const forceRestart of [false, true]) {
            it(`should not kill the next recorder if a start had forceRestart=${forceRestart}`, async function () {
              await driver.stopRecordingScreen();
              holdNextLookup();
              const started = assert.rejects(driver.startRecordingScreen({forceRestart}), /session has ended/);
              await verifyNextRecorderIsNotKilled();
              await started;
            });
          }

          it('should not kill the next recorder if a start has failed', async function () {
            await driver.stopRecordingScreen();
            fileExists.onSecondCall().callsFake(async () => {
              processes[1].die();
              holdNextLookup();
              return false;
            });
            const started = assert.rejects(driver.startRecordingScreen(), /has unexpectedly ended/);
            await verifyNextRecorderIsNotKilled();
            await started;
          });

          it('should not kill the next recorder if the support check of a start ends later', async function () {
            await driver.stopRecordingScreen();
            const apiLevel = Promise.withResolvers<number>();
            (adb.getApiLevel as sinon.SinonStub).returns(apiLevel.promise);
            const started = assert.rejects(driver.startRecordingScreen(), /session has ended/);
            await driver.deleteSession();
            const nextSessionRecorder = await startNextSessionRecorder();
            apiLevel.resolve(34);
            await started;
            assert.equal(nextSessionRecorder.isOnDevice, true);
          });
        });

        describe('while the recording is being retrieved', function () {
          let firstPull: PromiseWithResolvers<void>;
          let firstPullStarted: PromiseWithResolvers<void>;
          let firstPullFinished: PromiseWithResolvers<void>;

          beforeEach(function () {
            firstPull = Promise.withResolvers();
            firstPullFinished = Promise.withResolvers();
            firstPullStarted = Promise.withResolvers();
            pull.onFirstCall().callsFake(async (src, dst) => {
              firstPullStarted.resolve();
              await firstPull.promise;
              assert.ok(deviceFiles.has(src), `${src} does not exist`);
              await support.fs.writeFile(dst, src);
              firstPullFinished.resolve();
            });
          });

          it('should let the running call pull all chunks and delete them', async function () {
            const secondChunk = await startSecondChunk();
            const stopped = driver.stopRecordingScreen();
            await firstPullStarted.promise;
            await driver.deleteSession();
            assert.deepEqual([...deviceFiles], [firstChunk, secondChunk]);

            firstPull.resolve();
            assert.equal(await stopped, toBase64(firstChunk, secondChunk));
            assert.equal(deviceFiles.size, 0);
            sinon.assert.calledTwice(pull);
          });

          it('should pull a chunk whose file is found after the session has ended', async function () {
            const fileCheck = Promise.withResolvers<boolean>();
            fileExists.onSecondCall().returns(fileCheck.promise);
            endOnKill('end');
            const secondChunk = await startSecondChunk();
            const stopped = driver.stopRecordingScreen();
            await firstPullStarted.promise;
            await driver.deleteSession();

            fileCheck.resolve(true);
            await setImmediate();
            firstPull.resolve();
            assert.equal(await stopped, toBase64(firstChunk, secondChunk));
            assert.equal(deviceFiles.size, 0);
          });

          it('should pull a chunk whose file is found after the other chunks have been pulled', async function () {
            const fileCheck = Promise.withResolvers<boolean>();
            fileExists.onSecondCall().returns(fileCheck.promise);
            endOnKill('end');
            const secondChunk = await startSecondChunk();
            const stopped = driver.stopRecordingScreen();
            await firstPullStarted.promise;
            await driver.deleteSession();
            firstPull.resolve();
            await firstPullFinished.promise;
            await setImmediate();
            assert.deepEqual([...deviceFiles], [firstChunk, secondChunk]);

            fileCheck.resolve(true);
            assert.equal(await stopped, toBase64(firstChunk, secondChunk));
            assert.equal(deviceFiles.size, 0);
          });

          it('should wait until the recorder is stopped, but not until the chunks are pulled', async function () {
            const lookup = Promise.withResolvers<number[]>();
            getProcessIds.onFirstCall().returns(lookup.promise);
            getProcessIds.resetHistory();
            const stopped = driver.stopRecordingScreen();
            let isSessionDeleted = false;
            const deleted = (async () => {
              await driver.deleteSession();
              isSessionDeleted = true;
            })();
            await setImmediate();
            assert.equal(isSessionDeleted, false);

            lookup.resolve([42]);
            await deleted;
            assert.equal(processes[0].isOnDevice, false);
            assert.deepEqual([...deviceFiles], [firstChunk]);

            firstPull.resolve();
            assert.equal(await stopped, toBase64(firstChunk));
            assert.equal(deviceFiles.size, 0);
          });

          it('should delete the chunks at once if the session is shut down unexpectedly', async function () {
            driver.sessionId = 'session';
            await startSecondChunk();
            const stopped = assert.rejects(driver.stopRecordingScreen(), /does not exist/);
            await firstPullStarted.promise;
            await driver.startUnexpectedShutdown();
            assert.equal(deviceFiles.size, 0);

            firstPull.resolve();
            await stopped;
          });

          it('should delete the chunks at once if the session is shut down unexpectedly twice', async function () {
            driver.sessionId = 'session';
            const lookup = Promise.withResolvers<number[]>();
            getProcessIds.resetHistory();
            getProcessIds.onFirstCall().returns(lookup.promise);
            const stopped = assert.rejects(driver.stopRecordingScreen(), /does not exist/);
            const shutdown = driver.startUnexpectedShutdown();
            await setImmediate();
            await driver.startUnexpectedShutdown();
            lookup.resolve([42]);
            await shutdown;
            assert.equal(deviceFiles.size, 0);

            firstPull.resolve();
            await stopped;
          });

          it('should not kill the recorder while it is being stopped', async function () {
            const killStarted = Promise.withResolvers<void>();
            const killed = Promise.withResolvers<void>();
            const signals: string[] = [];
            shell.withArgs(sinon.match.array.startsWith(['kill'])).callsFake(async ([, signal]) => {
              signals.push(signal);
              killStarted.resolve();
              await killed.promise;
              processes.filter((proc) => proc.isOnDevice).forEach((proc) => proc.die());
              return '';
            });
            firstPull.resolve();
            const stopped = driver.stopRecordingScreen();
            await killStarted.promise;
            const deleted = driver.deleteSession();
            await setImmediate();
            killed.resolve();
            await Promise.allSettled([stopped, deleted]);

            assert.deepEqual(signals, ['-2']);
            assert.equal(await stopped, toBase64(firstChunk));
            assert.equal(deviceFiles.size, 0);
          });

          it('should kill the recorder before the session ends if it cannot be stopped', async function () {
            const interrupt = shell.withArgs(sinon.match.array.startsWith(['kill', '-2']));
            interrupt.rejects(new Error('device offline'));
            const processStop = Promise.withResolvers<void>();
            sandbox.stub(processes[0], 'stop').returns(processStop.promise);
            const stopped = assert.rejects(driver.stopRecordingScreen(), /Unable to stop screen recording/);
            let wasRecording: boolean | undefined;
            const deleted = (async () => {
              await driver.deleteSession();
              wasRecording = processes[0].isOnDevice;
            })();
            await setImmediate();
            processStop.reject(new Error('timed out'));

            await stopped;
            await deleted;
            sinon.assert.called(interrupt);
            assert.equal(wasRecording, false);
            assert.equal(deviceFiles.size, 0);
          });

          for (const failures of [1, 2]) {
            it(`should stop the recorder before the session ends if interrupting it fails ${failures}x`, async function () {
              const interruptStarted = Promise.withResolvers<void>();
              const firstInterrupt = Promise.withResolvers<string>();
              const interrupt = shell.withArgs(sinon.match.array.startsWith(['kill', '-2']));
              interrupt.callsFake(async () => {
                if (interrupt.callCount === 1) {
                  interruptStarted.resolve();
                  return await firstInterrupt.promise;
                }
                assert.equal(processes[0].isRunning, false);
                if (interrupt.callCount <= failures) {
                  throw new Error('device offline');
                }
                processes[0].die();
                return '';
              });
              const stopped = driver.stopRecordingScreen();
              await interruptStarted.promise;
              const deleted = driver.deleteSession();
              await setImmediate();
              firstInterrupt.reject(new Error('device offline'));

              await deleted;
              assert.equal(processes[0].isOnDevice, false);
              // A killed recorder would not finish its file
              const signals = shell.args.filter(([[cmd]]) => cmd === 'kill').map(([[, signal]]) => signal);
              assert.deepEqual(signals, failures === 1 ? ['-2', '-2'] : ['-2', '-2', '-15']);
              firstPull.resolve();
              assert.equal(await stopped, toBase64(firstChunk));
              assert.equal(deviceFiles.size, 0);
            });
          }

          it('should delete the chunks if they cannot be pulled', async function () {
            const pullError = new Error('connection lost');
            const stopped = assert.rejects(driver.stopRecordingScreen(), (err) => err === pullError);
            await firstPullStarted.promise;
            await driver.deleteSession();
            assert.deepEqual([...deviceFiles], [firstChunk]);
            shell.resetHistory();
            firstPull.reject(pullError);

            await stopped;
            sinon.assert.calledOnceWithExactly(shell, ['rm', '-f', firstChunk]);
            assert.equal(deviceFiles.size, 0);
            assert.equal(driver._screenRecordingProperties, undefined);
            sinon.assert.neverCalledWith(warn, sinon.match(/kept on the device/));
          });

          for (const step of ['pulled', 'uploaded']) {
            it(`should not start another recording if the previous one was being ${step}`, async function () {
              const uploading = Promise.withResolvers<void>();
              const uploadStarted = Promise.withResolvers<void>();
              upload.callsFake(async () => {
                uploadStarted.resolve();
                await uploading.promise;
              });
              driver.sessionId = 'session';
              await startSecondChunk();
              const started = assert.rejects(driver.startRecordingScreen(options), /session has ended/);
              await firstPullStarted.promise;
              if (step === 'uploaded') {
                firstPull.resolve();
                await uploadStarted.promise;
              }
              await driver.deleteSession();
              const nextSessionRecorder = await startNextSessionRecorder();
              getProcessIds.rejects(new Error('device offline'));
              firstPull.resolve();
              uploading.resolve();

              await started;
              assert.equal(processes.length, 3);
              assert.equal(nextSessionRecorder.isRunning, true);
              assert.equal(driver._screenRecordingProperties, undefined);
              assert.equal(deviceFiles.size, 0);
            });
          }

          it('should not start another recording if the session ends while the leftovers are being killed', async function () {
            const killStarted = Promise.withResolvers<void>();
            const killed = Promise.withResolvers<void>();
            shell.withArgs(sinon.match.array.startsWith(['kill', '-15'])).callsFake(async () => {
              killStarted.resolve();
              await killed.promise;
              processes.filter((proc) => proc.isOnDevice).forEach((proc) => proc.die());
              return '';
            });
            driver.sessionId = 'session';
            const started = assert.rejects(driver.startRecordingScreen({forceRestart: true}), /session has ended/);
            await killStarted.promise;
            const deleted = driver.deleteSession();
            await setImmediate();
            killed.resolve();

            await started;
            await deleted;
            assert.equal(processes.length, 1);
            assert.equal(deviceFiles.size, 0);
          });

          it('should not kill the next recorder if the first chunk does not start', async function () {
            const fileCheck = Promise.withResolvers<boolean>();
            fileExists.onSecondCall().returns(fileCheck.promise);
            const started = assert.rejects(driver.startRecordingScreen({forceRestart: true}));
            await setImmediate();
            await driver.deleteSession();
            const nextSessionRecorder = await startNextSessionRecorder();

            fileCheck.reject(new Error('device offline'));
            await started;
            assert.equal(nextSessionRecorder.isRunning, true);
          });

          it('should not report the recording as kept if the session ends during the file check', async function () {
            const fileCheck = Promise.withResolvers<string>();
            const fileCheckStarted = Promise.withResolvers<void>();
            shell.withArgs(sinon.match.array.startsWith(['sh', '-c'])).callsFake(async () => {
              fileCheckStarted.resolve();
              return await fileCheck.promise;
            });
            const pullError = new Error('connection lost');
            const stopped = assert.rejects(driver.stopRecordingScreen(), (err) => err === pullError);
            await firstPullStarted.promise;
            firstPull.reject(pullError);
            await fileCheckStarted.promise;
            await driver.deleteSession();
            fileCheck.resolve('');

            await stopped;
            assert.equal(deviceFiles.size, 0);
            sinon.assert.neverCalledWith(warn, sinon.match(/kept on the device/));
          });

          it('should delete the chunks before they are uploaded', async function () {
            const uploading = Promise.withResolvers<void>();
            const uploadStarted = Promise.withResolvers<void>();
            upload.callsFake(async () => {
              uploadStarted.resolve();
              await uploading.promise;
            });
            const stopped = driver.stopRecordingScreen(options);
            await firstPullStarted.promise;
            await driver.deleteSession();
            firstPull.resolve();
            await uploadStarted.promise;
            assert.equal(deviceFiles.size, 0);

            uploading.reject(uploadError);
            await assert.rejects(stopped, (err) => err === uploadError);
            assert.equal(driver._screenRecordingProperties, undefined);
          });
        });
      });
    });
  });
});

class FakeScreenRecord extends EventEmitter {
  isRunning = false;
  isOnDevice = false;

  async start(): Promise<void> {
    this.isRunning = true;
    this.isOnDevice = true;
  }

  async stop(): Promise<void> {
    this.isRunning = false;
  }

  end(): void {
    this.isRunning = false;
    this.isOnDevice = false;
    this.emit('end', 0, null);
  }

  die(): void {
    this.isRunning = false;
    this.isOnDevice = false;
    this.emit('die', 1, null);
  }
}
