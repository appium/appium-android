import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {ADB} from 'appium-adb';
import sinon from 'sinon';
import {SubProcess} from 'teen_process';

import {SettingsApp} from '../../lib/client.js';
import {LOCATION_RECEIVER, LOCATION_RETRIEVAL_ACTION, LOCATION_SERVICE} from '../../lib/constants.js';
import {LOG_PREFIX} from '../../lib/logger.js';

const serviceArgs = (extras: string) => ['am', 'start-foreground-service', ...extras.split(' '), LOCATION_SERVICE];

describe('geolocation', function () {
  let sandbox: sinon.SinonSandbox;
  let adb: ADB;
  let client: SettingsApp;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    adb = new ADB();
    client = new SettingsApp({adb});
  });
  afterEach(function () {
    sandbox.restore();
  });

  describe('setGeoLocation on a real device', function () {
    let shell: sinon.SinonStub;
    beforeEach(function () {
      shell = sandbox.stub(adb, 'shell').resolves('');
    });

    it('should start the location service with the coordinates', async function () {
      await client.setGeoLocation({longitude: 50.5, latitude: '-30.123456'});
      sinon.assert.calledOnceWithExactly(shell, serviceArgs('-e longitude 50.5 -e latitude -30.12345'));
    });

    it('should pass the optional values', async function () {
      const location = {longitude: 13.4, latitude: 52.52, altitude: 34.000001, speed: '2.5', bearing: 359.9};
      await client.setGeoLocation({...location, accuracy: 12.5, satellites: 7});
      sinon.assert.calledOnceWithExactly(
        shell,
        serviceArgs(
          '-e longitude 13.4 -e latitude 52.52 -e altitude 34.00001 -e speed 2.5 -e bearing 359.9 -e accuracy 12.5',
        ),
      );
    });

    it('should pass the zero accuracy as is', async function () {
      // The Location type docs say that real devices need an accuracy greater than 0,
      // but only negative values are rejected for now.
      await client.setGeoLocation({longitude: 1, latitude: 2, accuracy: 0});
      sinon.assert.calledOnceWithExactly(shell, serviceArgs('-e longitude 1 -e latitude 2 -e accuracy 0'));
    });

    it('should skip optional values that are not numbers', async function () {
      await client.setGeoLocation({longitude: 1, latitude: 2, altitude: 'high', speed: null});
      sinon.assert.calledOnceWithExactly(shell, serviceArgs('-e longitude 1 -e latitude 2'));
    });

    it('should reject missing or invalid coordinates', async function () {
      await assert.rejects(client.setGeoLocation({latitude: 2} as any), /longitude must be provided/);
      await assert.rejects(client.setGeoLocation({longitude: 1, latitude: 'north'}), /latitude is expected .* 'north'/);
      sinon.assert.notCalled(shell);
    });

    it('should reject out of range optional values', async function () {
      for (const [extra, error] of [
        [{speed: -0.5}, /-0\.5 is expected to be 0\.0 or greater/],
        [{bearing: 360}, /360 is expected to be in \[0, 360\) range/],
        [{bearing: -1}, /-1 is expected to be in \[0, 360\)/],
        [{accuracy: -3}, /-3 is expected to be 0\.0 or greater/],
      ] as const) {
        await assert.rejects(client.setGeoLocation({longitude: 1, latitude: 2, ...extra}), error);
      }
      sinon.assert.notCalled(shell);
    });
  });

  describe('setGeoLocation on an emulator', function () {
    let adbExec: sinon.SinonStub;
    let resetToken: sinon.SinonStub;
    beforeEach(function () {
      adbExec = sandbox.stub(adb, 'adbExec').resolves('');
      resetToken = sandbox.stub(adb, 'resetTelnetAuthToken').resolves(true);
    });

    async function geoFixArgs(location: Record<string, any>): Promise<string[][]> {
      adbExec.resetHistory();
      await client.setGeoLocation(location as any, true);
      return adbExec.args.map(([args]) => args);
    }
    // the values passed to the first `geo fix` command
    const fixArgs = async (location: Record<string, any>) => (await geoFixArgs(location))[0].slice(3).join(' ');

    it('should send the coordinates twice with dot and comma separators', async function () {
      assert.deepStrictEqual(await geoFixArgs({longitude: 1.5, latitude: -2.25, bearing: 400}), [
        ['emu', 'geo', 'fix', '1.5', '-2.25'],
        ['emu', 'geo', 'fix', '1,5', '-2,25'],
      ]);
      sinon.assert.calledOnce(resetToken);
      assert.ok(resetToken.calledBefore(adbExec));
    });

    it('should pass altitude, satellites and speed', async function () {
      assert.strictEqual(
        await fixArgs({longitude: 1, latitude: 2, altitude: 3.5, satellites: 5, speed: 9}),
        '1 2 3.5 5 9',
      );
    });

    it('should fill in default altitude and satellites', async function () {
      assert.strictEqual(await fixArgs({longitude: 1, latitude: 2, satellites: '4'}), '1 2 0 4');
      assert.strictEqual(await fixArgs({longitude: 1, latitude: 2, speed: 7}), '1 2 0 12 7');
    });

    it('should ignore satellites outside of the 1..12 range', async function () {
      for (const satellites of [0, 13, 'many']) {
        assert.strictEqual(await fixArgs({longitude: 1, latitude: 2, altitude: 3, satellites}), '1 2 3');
      }
    });
  });

  describe('getGeoLocation', function () {
    it('should parse the location from the broadcast output', async function () {
      const broadcast = sandbox
        .stub(client, 'checkBroadcast')
        .resolves(
          'Broadcasting: Intent { act=io.appium.settings.location flg=0x400000 }\n' +
            'Broadcast completed: result=-1, data="37.4219983 -122.0840000 5.1234567"',
        );
      assert.deepStrictEqual(await client.getGeoLocation(), {
        latitude: '37.4219983',
        longitude: '-122.0840000',
        altitude: '5.1234567',
      });
      sinon.assert.calledOnceWithExactly(
        broadcast,
        ['-n', LOCATION_RECEIVER, '-a', LOCATION_RETRIEVAL_ACTION],
        'retrieve geolocation',
        true,
      );
    });

    it('should fail if the device has no location', async function () {
      // LocationInfoReceiver sets RESULT_CANCELED and empty data if there is no location
      sandbox.stub(client, 'requireRunning').resolves(client);
      sandbox
        .stub(adb, 'shell')
        .resolves(
          `Broadcasting: Intent { act=${LOCATION_RETRIEVAL_ACTION} flg=0x400000 }\n` +
            'Broadcast completed: result=0, data=""',
        );
      await assert.rejects(client.getGeoLocation(), /Cannot execute the 'retrieve geolocation' action/);
    });
  });

  describe('refreshGeoLocationCache', function () {
    it('should only send the request if waiting is disabled', async function () {
      const requireRunning = sandbox.stub(client, 'requireRunning').resolves(client);
      const broadcast = sandbox.stub(client, 'checkBroadcast').resolves('result=-1');
      await client.refreshGeoLocationCache(0);
      sinon.assert.calledOnceWithExactly(requireRunning, {shouldRestoreCurrentApp: true});
      sinon.assert.calledOnceWithExactly(
        broadcast,
        ['-n', LOCATION_RECEIVER, '-a', LOCATION_RETRIEVAL_ACTION, '--ez', 'forceUpdate', 'true'],
        'refresh GPS cache',
        false,
      );
    });

    describe('waiting for the logcat confirmation', function () {
      const TIMEOUT_MS = 20000;
      const TIMEOUT_ERROR = /The GPS cache has not been refreshed within 20000ms timeout/;
      let clock: sinon.SinonFakeTimers;
      let start: sinon.SinonStub;
      // the logcat monitor created by the command under test
      const monitor = (): SubProcess => start.lastCall.thisValue;
      let stop: sinon.SinonStub;
      let broadcast: sinon.SinonStub;
      let isRunning: boolean;

      beforeEach(function () {
        clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
        sandbox.stub(client, 'requireRunning').resolves(client);
        broadcast = sandbox.stub(client, 'checkBroadcast').resolves('result=-1');
        start = sandbox.stub(SubProcess.prototype, 'start').resolves();
        isRunning = true;
        sandbox.stub(SubProcess.prototype, 'isRunning').get(() => isRunning);
        stop = sandbox.stub(SubProcess.prototype, 'stop').resolves();
      });
      afterEach(function () {
        clock.restore();
      });

      function assertCleanedUp() {
        for (const event of ['exit', 'lines-stdout', 'lines-stderr']) {
          assert.strictEqual(monitor().listenerCount(event), 0, `'${event}' listener left behind`);
        }
        assert.strictEqual(clock.countTimers(), 0, 'timer left behind');
        sinon.assert.calledOnce(stop);
      }

      // `adb logcat` prints in the threadtime format by default
      const logLine = (level: string, message: string) =>
        `12-09 21:54:53.123  4567  4589 ${level} LocationTracker: ${message}`;
      const UNRELATED_LINE = logLine('W', 'Failed to retrieve the current location from Play Services');

      /** Starts the command and lets it run until it waits for the logcat confirmation. */
      async function startRefresh(): Promise<{promise: Promise<void>; isSettled: () => boolean}> {
        let settled = false;
        const promise = client.refreshGeoLocationCache(TIMEOUT_MS).finally(() => {
          settled = true;
        });
        // swallowed here and checked by the caller, so an early rejection is not reported as unhandled
        promise.catch(() => {});
        await new Promise((resolve) => setImmediate(resolve));
        return {promise, isSettled: () => settled};
      }

      for (const source of ['Play Services', 'Location Manager']) {
        it(`should resolve once logcat reports the location retrieved from ${source}`, async function () {
          const {promise} = await startRefresh();
          sinon.assert.calledOnceWithExactly(start, 0);
          assert.ok(monitor().rep.endsWith('logcat -s LocationTracker'), monitor().rep);
          sinon.assert.callOrder(start, broadcast);

          monitor().emit('lines-stdout', [UNRELATED_LINE]);
          monitor().emit('lines-stdout', [
            logLine('D', `The current location has been successfully retrieved from ${source}`),
          ]);
          await promise;
          assertCleanedUp();
        });

        it(`should reject with the stop error if logcat reports the location from ${source} but cannot be stopped`, async function () {
          stop.callsFake(function (this: SubProcess) {
            return Promise.reject(new Error(`Process didn't end after 10000ms (cmd: '${this.rep}')`));
          });
          const {promise} = await startRefresh();
          monitor().emit('lines-stdout', [
            logLine('D', `The current location has been successfully retrieved from ${source}`),
          ]);
          await assert.rejects(promise, {
            message: `Process didn't end after 10000ms (cmd: '${monitor().rep}')`,
          });
          assertCleanedUp();
        });
      }

      it('should reject on timeout if logcat reports nothing relevant', async function () {
        const {promise, isSettled} = await startRefresh();
        monitor().emit('lines-stdout', [UNRELATED_LINE]);
        await clock.tickAsync(TIMEOUT_MS - 1);
        assert.strictEqual(isSettled(), false);
        await clock.tickAsync(1);
        await assert.rejects(promise, TIMEOUT_ERROR);
        assertCleanedUp();
      });

      it('should reject without waiting for the timeout if logcat exits early', async function () {
        const {promise} = await startRefresh();
        monitor().emit('exit', 1, null);
        await assert.rejects(promise, TIMEOUT_ERROR);
        assertCleanedUp();
      });

      it('should stop the logcat monitor without waiting for the timeout if the broadcast fails', async function () {
        broadcast.rejects(
          new Error(`Cannot execute the 'refresh GPS cache' action. Check the logcat output for more details.`),
        );
        const {promise} = await startRefresh();
        await assert.rejects(promise, /^Error: Cannot execute the 'refresh GPS cache' action\./);
        assertCleanedUp();
      });

      it('should report the broadcast failure if the logcat monitor then cannot be stopped', async function () {
        const debug = sandbox.stub(client.log, 'debug');
        broadcast.rejects(
          new Error(`Cannot execute the 'refresh GPS cache' action. Check the logcat output for more details.`),
        );
        stop.callsFake(function (this: SubProcess) {
          // the message teen_process uses when the process ignores SIGTERM
          return Promise.reject(new Error(`Process didn't end after 10000ms (cmd: '${this.rep}')`));
        });
        const {promise} = await startRefresh();
        await assert.rejects(promise, /^Error: Cannot execute the 'refresh GPS cache' action\./);
        sinon.assert.calledWithExactly(
          debug,
          LOG_PREFIX,
          `Cannot stop the logcat monitor: Process didn't end after 10000ms (cmd: '${monitor().rep}')`,
        );
      });

      it('should not leave the timeout behind if the logcat monitor cannot be started', async function () {
        isRunning = false;
        start.rejects(Object.assign(new Error('spawn /opt/android-sdk/platform-tools/adb EACCES'), {code: 'EACCES'}));
        const {promise} = await startRefresh();
        await assert.rejects(promise, /^Error: spawn \/opt\/android-sdk\/platform-tools\/adb EACCES$/);
        sinon.assert.notCalled(broadcast);
        sinon.assert.notCalled(stop);
        for (const event of ['exit', 'lines-stdout', 'lines-stderr']) {
          assert.strictEqual(monitor().listenerCount(event), 0, `'${event}' listener left behind`);
        }
        assert.strictEqual(clock.countTimers(), 0, 'timer left behind');
      });

      it('should report the broadcast failure if logcat exits while the broadcast is still being sent', async function () {
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => unhandled.push(reason);
        process.on('unhandledRejection', onUnhandled);
        try {
          let failBroadcast!: (err: Error) => void;
          broadcast.returns(new Promise((_resolve, reject) => (failBroadcast = reject)));
          const {promise} = await startRefresh();
          monitor().emit('exit', 1, null);
          // teen_process no longer reports an exited process as running
          isRunning = false;
          await new Promise((resolve) => setImmediate(resolve));
          failBroadcast(
            new Error(`Cannot execute the 'refresh GPS cache' action. Check the logcat output for more details.`),
          );
          await assert.rejects(promise, /^Error: Cannot execute the 'refresh GPS cache' action\./);
          await new Promise((resolve) => setImmediate(resolve));
          assert.deepEqual(unhandled, []);
          for (const event of ['exit', 'lines-stdout', 'lines-stderr']) {
            assert.strictEqual(monitor().listenerCount(event), 0, `'${event}' listener left behind`);
          }
          assert.strictEqual(clock.countTimers(), 0, 'timer left behind');
          sinon.assert.notCalled(stop);
        } finally {
          process.off('unhandledRejection', onUnhandled);
        }
      });
    });
  });
});
