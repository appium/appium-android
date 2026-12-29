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
        upload.onFirstCall().rejects(uploadError);
        await assert.rejects(driver.stopRecordingScreen(options), (err) => err === uploadError);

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

      describe('when the session ends', function () {
        beforeEach(function () {
          sandbox.stub(adb, 'stopLogcat').resolves();
          getProcessIds.callsFake(async () => (processes.some((proc) => proc.isOnDevice) ? [42] : []));
          shell.withArgs(sinon.match.array.startsWith(['kill'])).callsFake(async () => {
            processes.filter((proc) => proc.isOnDevice).forEach((proc) => proc.die());
            return '';
          });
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

        it('should stop the local process and delete its file if the device kill fails', async function () {
          shell.withArgs(sinon.match.array.startsWith(['kill'])).rejects(new Error('device offline'));
          await driver.deleteSession();

          sinon.assert.calledWith(warn, sinon.match(/device offline/));
          assert.equal(processes[0].isRunning, false);
          assert.equal(deviceFiles.size, 0);
        });

        it('should delete a chunk whose file check is still pending', async function () {
          const fileCheck = Promise.withResolvers<boolean>();
          fileExists.onSecondCall().returns(fileCheck.promise);
          await startSecondChunk();
          await driver.deleteSession();

          fileCheck.resolve(true);
          await setImmediate();
          assert.equal(deviceFiles.size, 0);
          assert.equal(processes[1].isRunning, false);
          processes[1].end();
          assert.equal(processes.length, 2);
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
