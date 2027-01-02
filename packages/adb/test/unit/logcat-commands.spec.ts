import assert from 'node:assert/strict';
import events from 'node:events';
import {describe, it, beforeEach, afterEach, mock} from 'node:test';

import sinon from 'sinon';

let currentExec: (...args: any[]) => any = async () => ({stdout: '', stderr: ''});
let currentSubProcess: (...args: any[]) => any = () => ({});

// Must remain a real `function` (not a method/arrow) since logcat.ts invokes it with `new`.
function SubProcessMock(...args: any[]) {
  return currentSubProcess(...args);
}

mock.module('teen_process', {
  namedExports: {
    exec: (...args: any[]) => currentExec(...args),
    SubProcess: SubProcessMock,
  },
});

const {Logcat} = await import('../../lib/logcat.js');

describe('logcat commands', function () {
  let sandbox: sinon.SinonSandbox;
  const adb = {path: 'dummyPath', defaultArgs: []};
  const logcat = new Logcat({adb, debug: false, debugTrace: false});

  beforeEach(function () {
    sandbox = sinon.createSandbox();
  });

  afterEach(function () {
    sandbox.verify();
    sandbox.restore();
  });

  describe('startCapture', function () {
    it('should correctly call subprocess and should resolve promise', async function () {
      const conn = new events.EventEmitter();
      (conn as any).start = () => {};
      currentSubProcess = sandbox
        .stub()
        .withArgs('dummyPath', ['logcat', '-v', 'brief', 'yolo2:d', '*:v'])
        .onFirstCall()
        .returns(conn);
      setTimeout(function () {
        conn.emit('line-stdout', '- beginning of system\r');
      }, 0);
      await logcat.startCapture({
        format: 'brief',
        filterSpecs: ['yolo2:d', ':k', '-asd:e'],
      });
      const logs = logcat.getLogs();
      assert.ok(logs.length > 0);
    });
    it('should correctly call subprocess and should reject promise', async function () {
      const conn = new events.EventEmitter();
      (conn as any).start = () => {};
      currentSubProcess = sandbox
        .stub()
        .withArgs('dummyPath', ['logcat', '-v', 'threadtime'])
        .onFirstCall()
        .returns(conn);
      setTimeout(function () {
        conn.emit('line-stderr', 'execvp()');
      }, 0);
      await assert.rejects(logcat.startCapture(), /Logcat/);
    });
    it('should correctly call subprocess and should resolve promise if it fails on startup', async function () {
      const conn = new events.EventEmitter();
      (conn as any).start = () => {};
      currentSubProcess = sandbox
        .stub()
        .withArgs('dummyPath', ['logcat', '-v', 'threadtime'])
        .onFirstCall()
        .returns(conn);
      setTimeout(function () {
        conn.emit('line-stderr', 'something');
      }, 0);
      const rejectedWithLogcat = await logcat.startCapture().then(
        () => false,
        (err: Error) => err.message.includes('Logcat'),
      );
      assert.ok(!rejectedWithLogcat);
    });
    it('should default empty tags, drop rules with colons in tags, and validate multi-rule strings', async function () {
      const conn = new events.EventEmitter();
      (conn as any).start = () => {};
      let capturedBin: string | undefined;
      let capturedArgs: string[] | undefined;
      currentSubProcess = (bin: string, args: string[]) => {
        capturedBin = bin;
        capturedArgs = args;
        return conn;
      };
      setTimeout(function () {
        conn.emit('line-stdout', 'ready');
      }, 0);
      await logcat.startCapture({
        format: 'brief',
        filterSpecs: [
          ':W',
          'my:tag:E',
          'my:tag:invalid',
          'A:I B:D',
          'my:tag:E *:S',
          ':W *:S',
          'Tag: E',
          'C:E,D:W',
          'A:I -c',
          'MyTag:E\n',
          'Line1:W\r\nLine2:D',
          'B:W\x00-c',
        ],
      });
      assert.equal(capturedBin, 'dummyPath');
      assert.deepEqual(capturedArgs, [
        'logcat',
        '-v',
        'brief',
        '*:W',
        'A:I',
        'B:D',
        '*:S',
        '*:W',
        '*:S',
        'Tag:v',
        'E',
        'C:E',
        'D:W',
        'A:I',
        'MyTag:E',
        'Line1:W',
        'Line2:D',
      ]);
    });
    it('should clear the startup timeout when output arrives and settle when stopped early', async function () {
      const clock = sandbox.useFakeTimers();
      try {
        const lc = new Logcat({adb, debug: false, debugTrace: false});
        const conn1 = new events.EventEmitter();
        (conn1 as any).start = async () => {};
        currentSubProcess = () => conn1;

        const start1 = lc.startCapture();
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(clock.countTimers(), 1);
        conn1.emit('line-stdout', 'first line');
        await start1;
        assert.equal(clock.countTimers(), 0);

        const conn2 = new events.EventEmitter();
        (conn2 as any).isRunning = true;
        (conn2 as any).start = async () => {};
        (conn2 as any).stop = async () => {
          (conn2 as any).isRunning = false;
        };
        currentSubProcess = () => conn2;

        const start2 = lc.startCapture();
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(clock.countTimers(), 1);
        await lc.stopCapture();
        await start2;
        assert.equal(clock.countTimers(), 0);
      } finally {
        clock.restore();
      }
    });
  });

  describe('getLogs', function () {
    async function startCapture(): Promise<{lc: InstanceType<typeof Logcat>; conn: events.EventEmitter}> {
      const conn = new events.EventEmitter();
      (conn as any).start = () => {};
      currentSubProcess = () => conn;
      const lc = new Logcat({adb, debug: false, debugTrace: false});
      setTimeout(function () {
        conn.emit('line-stdout', 'first line');
      }, 0);
      await lc.startCapture();
      return {lc, conn};
    }

    it('should not return the first line again once it has been read', async function () {
      const {lc} = await startCapture();
      assert.deepEqual(
        lc.getLogs().map(({message}) => message),
        ['first line'],
      );
      assert.deepEqual(lc.getLogs(), []);
    });
    it('should only return the lines received since the previous call', async function () {
      const {lc, conn} = await startCapture();
      lc.getLogs();
      conn.emit('line-stdout', 'second line');
      conn.emit('line-stdout', 'third line');
      assert.deepEqual(
        lc.getLogs().map(({message}) => message),
        ['second line', 'third line'],
      );
      assert.deepEqual(lc.getLogs(), []);
    });
  });

  describe('clear', function () {
    it('should call logcat clear', async function () {
      currentExec = sandbox
        .stub()
        .withArgs(adb.path, [...adb.defaultArgs, 'logcat', '-c'])
        .onFirstCall();
      await logcat.clear();
    });
    it('should not fail if logcat clear fails', async function () {
      currentExec = sandbox
        .stub()
        .withArgs(adb.path, [...adb.defaultArgs, 'logcat', '-c'])
        .onFirstCall()
        .throws('Failed to clear');
      await assert.doesNotReject(logcat.clear());
    });
  });
});
