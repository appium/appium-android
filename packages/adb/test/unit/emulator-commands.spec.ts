import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, beforeEach, afterEach} from 'node:test';

import {fs, tempDir} from '@appium/support';
import sinon from 'sinon';

import {ADB} from '../../lib/adb.js';

const emulators = [
  {udid: 'emulator-5554', state: 'device', port: 5554},
  {udid: 'emulator-5556', state: 'device', port: 5556},
];
const fingerprintId = 1111;

const adb = new ADB();

describe('emulator commands', function () {
  let sandbox: sinon.SinonSandbox;
  let mocks: {adb: any};

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    mocks = {
      adb: sandbox.mock(adb),
    };
  });

  afterEach(function () {
    sandbox.verify();
    sandbox.restore();
  });

  describe('emu', function () {
    describe('isEmulatorConnected', function () {
      it('should verify emulators state', async function () {
        mocks.adb.expects('getConnectedEmulators').atLeast(3).returns(emulators);
        adb.curDeviceId = 'emulator-5554';
        assert.strictEqual(await adb.isEmulatorConnected(), true);
        adb.curDeviceId = 'emulator-5556';
        assert.strictEqual(await adb.isEmulatorConnected(), true);
        adb.curDeviceId = 'emulator-5558';
        assert.strictEqual(await adb.isEmulatorConnected(), false);
      });
    });
    describe('verifyEmulatorConnected', function () {
      it('should throw an exception on emulator not connected', async function () {
        adb.curDeviceId = 'emulator-5558';
        mocks.adb.expects('isEmulatorConnected').once().returns(false);
        await assert.rejects(adb.verifyEmulatorConnected());
      });
    });
    describe('fingerprint', function () {
      it('should throw exception on undefined fingerprintId', async function () {
        await assert.rejects(adb.fingerprint(undefined as any));
      });
      it('should call adbExec with the correct args', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'finger', 'touch', String(fingerprintId)])
          .returns();
        await adb.fingerprint(String(fingerprintId));
      });
    });
    describe('rotate', function () {
      it('should call adbExec with the correct args', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb.expects('adbExec').once().withExactArgs(['emu', 'rotate']).returns();
        await adb.rotate();
      });
    });
    describe('power methods', function () {
      it('should throw exception on invalid power ac state', async function () {
        await assert.rejects(adb.powerAC('dead' as any), /Wrong power AC state/);
      });
      it('should set the power ac off', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'power', 'ac', adb.POWER_AC_STATES.POWER_AC_OFF])
          .returns();
        await adb.powerAC('off');
      });
      it('should set the power ac on', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'power', 'ac', adb.POWER_AC_STATES.POWER_AC_ON])
          .returns();
        await adb.powerAC('on');
      });
      it('should throw exception on invalid power battery percent', async function () {
        await assert.rejects(adb.powerCapacity(-1), /should be valid integer between 0 and 100/);
        await assert.rejects(adb.powerCapacity('a' as any), /should be valid integer between 0 and 100/);
        await assert.rejects(adb.powerCapacity(500), /should be valid integer between 0 and 100/);
      });
      it('should set the power capacity', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb.expects('adbExec').once().withExactArgs(['emu', 'power', 'capacity', '0']).returns();
        await adb.powerCapacity(0);
      });
      it('should call methods to power off the emulator', async function () {
        mocks.adb.expects('powerAC').once().withExactArgs('off').returns();
        mocks.adb.expects('powerCapacity').once().withExactArgs(0).returns();
        await adb.powerOFF();
      });
    });
    describe('sendSMS', function () {
      it('should throw exception on invalid message', async function () {
        await assert.rejects(adb.sendSMS('+549341312345678' as any));
      });
      it('should throw exception on invalid phoneNumber', async function () {
        await assert.rejects(adb.sendSMS('' as any, 'Hello Appium'));
      });
      it('should call adbExec with the correct args', async function () {
        const phoneNumber = 4509;
        const message = ' Hello Appium ';
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'sms', 'send', `${phoneNumber}`, message])
          .returns();
        await adb.sendSMS(phoneNumber, message);
      });
    });
    describe('gsm signal method', function () {
      it('should throw exception on invalid strength', async function () {
        await assert.rejects(adb.gsmSignal(5 as any), /Invalid signal strength/);
      });
      it('should call adbExecEmu with the correct args', async function () {
        const signalStrength = 0;
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', 'signal-profile', `${signalStrength}`])
          .returns();
        await adb.gsmSignal(signalStrength);
      });
    });
    describe('gsm call methods', function () {
      it('should throw exception on invalid action', async function () {
        await assert.rejects(adb.gsmCall('+549341312345678' as any, 'call' as any));
      });
      it('should throw exception on invalid phoneNumber', async function () {
        await assert.rejects(adb.gsmCall('' as any, 'call'));
      });
      it('should set the correct method for making gsm call', async function () {
        const phoneNumber = 4509;
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', adb.GSM_CALL_ACTIONS.GSM_CALL, `${phoneNumber}`])
          .returns();
        await adb.gsmCall(phoneNumber, 'call');
      });
      it('should set the correct method for accepting gsm call', async function () {
        const phoneNumber = 4509;
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', adb.GSM_CALL_ACTIONS.GSM_ACCEPT, `${phoneNumber}`])
          .returns();
        await adb.gsmCall(phoneNumber, 'accept');
      });
      it('should set the correct method for refusing gsm call', async function () {
        const phoneNumber = 4509;
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', adb.GSM_CALL_ACTIONS.GSM_CANCEL, `${phoneNumber}`])
          .returns();
        await adb.gsmCall(phoneNumber, 'cancel');
      });
      it('should set the correct method for holding gsm call', async function () {
        const phoneNumber = 4509;
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', adb.GSM_CALL_ACTIONS.GSM_HOLD, `${phoneNumber}`])
          .returns();
        await adb.gsmCall(phoneNumber, 'hold');
      });
    });
    describe('network speed method', function () {
      it('should throw exception on invalid speed', async function () {
        await assert.rejects(adb.networkSpeed('light' as any), /Invalid network speed/);
      });
      for (const [key, value] of Object.entries(adb.NETWORK_SPEED)) {
        it(`should set network speed(${key}) correctly`, async function () {
          mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
          mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
          mocks.adb.expects('adbExec').once().withExactArgs(['emu', 'network', 'speed', value]).returns();
          await adb.networkSpeed(value);
        });
      }
    });
    describe('gsm voice method', function () {
      it('should throw exception on invalid strength', async function () {
        await assert.rejects(adb.gsmVoice('weird' as any), /Invalid gsm voice state/);
      });
      it('should set gsm voice to unregistered', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', 'voice', adb.GSM_VOICE_STATES.GSM_VOICE_UNREGISTERED])
          .returns();
        await adb.gsmVoice('unregistered');
      });
      it('should set gsm voice to home', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', 'voice', adb.GSM_VOICE_STATES.GSM_VOICE_HOME])
          .returns();
        await adb.gsmVoice('home');
      });
      it('should set gsm voice to roaming', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', 'voice', adb.GSM_VOICE_STATES.GSM_VOICE_ROAMING])
          .returns();
        await adb.gsmVoice('roaming');
      });
      it('should set gsm voice to searching', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', 'voice', adb.GSM_VOICE_STATES.GSM_VOICE_SEARCHING])
          .returns();
        await adb.gsmVoice('searching');
      });
      it('should set gsm voice to denied', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', 'voice', adb.GSM_VOICE_STATES.GSM_VOICE_DENIED])
          .returns();
        await adb.gsmVoice('denied');
      });
      it('should set gsm voice to off', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', 'voice', adb.GSM_VOICE_STATES.GSM_VOICE_OFF])
          .returns();
        await adb.gsmVoice('off');
      });
      it('should set gsm voice to on', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'gsm', 'voice', adb.GSM_VOICE_STATES.GSM_VOICE_ON])
          .returns();
        await adb.gsmVoice('on');
      });
    });
    describe('sensorSet method', function () {
      it('should throw exception on missing sensor name', async function () {
        await assert.rejects(adb.sensorSet('sensor' as any, undefined as any));
      });
      it('should throw exception on missing sensor value', async function () {
        await assert.rejects(adb.sensorSet('light' as any, undefined as any));
      });
      it('should call adb emu sensor set with the correct values', async function () {
        mocks.adb.expects('isEmulatorConnected').once().withExactArgs().returns(true);
        mocks.adb.expects('resetTelnetAuthToken').once().withExactArgs().returns();
        mocks.adb
          .expects('adbExec')
          .once()
          .withExactArgs(['emu', 'sensor', 'set', 'humidity', `${100}`])
          .returns();
        await adb.sensorSet('humidity' as any, 100 as any);
      });
    });
    describe('sensorGet method', function () {
      it('should throw exception on unsupported sensor name', async function () {
        await assert.rejects(adb.sensorGet('sensor' as any), /Unsupported sensor/);
      });
      it('should read the sensor value through the emulator console', async function () {
        mocks.adb
          .expects('execEmuConsoleCommand')
          .once()
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .returns('acceleration = 0:9.77631:0.812349');
        assert.deepStrictEqual(await adb.sensorGet('acceleration'), [0, 9.77631, 0.812349]);
      });
      it('should throw if the console output cannot be parsed', async function () {
        mocks.adb.expects('execEmuConsoleCommand').once().returns('sensor not found');
        await assert.rejects(adb.sensorGet('acceleration'), /Cannot parse/);
      });
      it('should turn a console KO reply into an error', async function () {
        mocks.adb
          .expects('execEmuConsoleCommand')
          .once()
          // execEmuConsoleCommand rejects KO replies with the bare reply text
          .callsFake(() => Promise.reject("KO: 'acceleration' sensor is disabled."));
        await assert.rejects(adb.sensorGet('acceleration'), (e: unknown) => {
          assert.ok(e instanceof Error);
          assert.match(e.message, /sensor is disabled/);
          return true;
        });
      });
    });
    describe('shake method', function () {
      it('should swing the x axis around the value at rest and restore it', async function () {
        mocks.adb.expects('getApiLevel').never();
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .once()
          .returns('acceleration = 1:9.8:0.5');
        const setCalls: string[] = [];
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withArgs(sinon.match((cmd: string[]) => cmd[1] === 'set'))
          .exactly(5)
          .callsFake(async (cmd: string[]) => {
            setCalls.push(cmd.join(' '));
            return '';
          });
        await adb.shake({durationMs: 4, phaseMs: 1});
        assert.deepStrictEqual(setCalls, [
          'sensor set acceleration 34:9.8:0.5',
          'sensor set acceleration -32:9.8:0.5',
          'sensor set acceleration 34:9.8:0.5',
          'sensor set acceleration -32:9.8:0.5',
          'sensor set acceleration 1:9.8:0.5',
        ]);
      });
      it('should restore the value at rest if a swing fails', async function () {
        mocks.adb.expects('getApiLevel').once().returns(34);
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .once()
          .returns('acceleration = 0:9.8:0');
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'set', 'acceleration', '33:9.8:0'])
          .once()
          .rejects(new Error('console is gone'));
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'set', 'acceleration', '0:9.8:0'])
          .once()
          .returns('');
        await assert.rejects(adb.shake({phaseMs: 1}), /console is gone/);
      });
      it('should swing the y axis when gravity is on the x axis', async function () {
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .once()
          .returns('acceleration = 9.8:0:0.5');
        const setCalls: string[] = [];
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withArgs(sinon.match((cmd: string[]) => cmd[1] === 'set'))
          .exactly(3)
          .callsFake(async (cmd: string[]) => {
            setCalls.push(cmd[3]);
            return '';
          });
        await adb.shake({durationMs: 2, phaseMs: 1});
        assert.deepStrictEqual(setCalls, ['9.8:33:0.5', '9.8:-33:0.5', '9.8:0:0.5']);
      });
      it('should report the swing error when the restore fails too', async function () {
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .once()
          .returns('acceleration = 0:9.8:0');
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'set', 'acceleration', '33:9.8:0'])
          .once()
          .rejects(new Error('console is gone'));
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'set', 'acceleration', '0:9.8:0'])
          .once()
          .rejects(new Error('restore timed out'));
        await assert.rejects(adb.shake({durationMs: 2, phaseMs: 1}), /console is gone/);
      });
      it('should reject with the value at rest when the final restore fails', async function () {
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .once()
          .returns('acceleration = 0:9.8:0');
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'set', 'acceleration', '33:9.8:0'])
          .once()
          .returns('');
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'set', 'acceleration', '0:9.8:0'])
          .once()
          .rejects(new Error('restore timed out'));
        await assert.rejects(
          adb.shake({durationMs: 1, phaseMs: 1}),
          /Could not restore the emulator accelerometer to 0:9.8:0: restore timed out/,
        );
      });
      for (const value of ['33:9.8:0.5', '9.8:-33:0.5']) {
        it(`should not shake around ${value}, which is not a device at rest`, async function () {
          mocks.adb.expects('execEmuConsoleCommand').once().returns(`acceleration = ${value}`);
          await assert.rejects(adb.shake({durationMs: 2, phaseMs: 1}), /not a device at rest/);
        });
      }
      it('should hold each swing for the full phase when the console replies slowly', async function () {
        const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'Date']});
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .once()
          .returns('acceleration = 0:9.8:0');
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withArgs(sinon.match((cmd: string[]) => cmd[1] === 'set'))
          .exactly(3)
          .callsFake(() => new Promise((resolve) => setTimeout(() => resolve(''), 300)));
        let done = false;
        // 300 ms per reply: swing, hold 150 ms, swing, hold 150 ms, restore
        const shaking = adb.shake({durationMs: 300, phaseMs: 150}).then(() => (done = true));
        await clock.tickAsync(1199);
        assert.strictEqual(done, false);
        await clock.tickAsync(1);
        await shaking;
      });
      it('should run concurrent shakes of the same device one after another', async function () {
        let x = 0;
        const calls: string[] = [];
        mocks.adb
          .expects('execEmuConsoleCommand')
          .exactly(8)
          .callsFake(async (cmd: string[]) => {
            calls.push(cmd.slice(1).join(' '));
            if (cmd[1] === 'get') {
              return `acceleration = ${x}:9.8:0`;
            }
            x = Number(cmd[3].split(':')[0]);
            return '';
          });
        await Promise.all([adb.shake({durationMs: 2, phaseMs: 1}), adb.shake({durationMs: 2, phaseMs: 1})]);
        const restCycle = [
          'get acceleration',
          'set acceleration 33:9.8:0',
          'set acceleration -33:9.8:0',
          'set acceleration 0:9.8:0',
        ];
        assert.deepStrictEqual(calls, [...restCycle, ...restCycle]);
      });
      it('should not touch the sensor if the value at rest is not a 3-axis value', async function () {
        mocks.adb.expects('getApiLevel').once().returns(34);
        mocks.adb.expects('execEmuConsoleCommand').once().returns('acceleration = 0:9.8');
        await assert.rejects(adb.shake(), /unexpected value/);
      });
      it('should swing twenty times for 150 ms each by default', async function () {
        mocks.adb.expects('getApiLevel').once().returns(34);
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .once()
          .returns('acceleration = 0:9.8:0');
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withArgs(sinon.match((cmd: string[]) => cmd[1] === 'set'))
          .exactly(21)
          .returns('');
        const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'Date']});
        let done = false;
        const shaking = adb.shake().then(() => (done = true));
        await clock.tickAsync(2999);
        assert.strictEqual(done, false);
        await clock.tickAsync(1);
        await shaking;
      });
      it('should swing sixteen times for 900 ms each on API level 30', async function () {
        mocks.adb.expects('getApiLevel').once().returns(30);
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withExactArgs(['sensor', 'get', 'acceleration'])
          .once()
          .returns('acceleration = 0:9.8:0');
        mocks.adb
          .expects('execEmuConsoleCommand')
          .withArgs(sinon.match((cmd: string[]) => cmd[1] === 'set'))
          .exactly(17)
          .returns('');
        const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'Date']});
        let done = false;
        const shaking = adb.shake().then(() => (done = true));
        await clock.tickAsync(14399);
        assert.strictEqual(done, false);
        await clock.tickAsync(1);
        await shaking;
      });
      for (const [apiLevel, durationMs, swings] of [
        [34, 1000, 7],
        [34, 50, 1],
        [30, 3000, 3],
      ]) {
        it(`should round ${durationMs} ms to ${swings} swings on API level ${apiLevel}`, async function () {
          mocks.adb.expects('getApiLevel').once().returns(apiLevel);
          mocks.adb
            .expects('execEmuConsoleCommand')
            .withExactArgs(['sensor', 'get', 'acceleration'])
            .once()
            .returns('acceleration = 0:9.8:0');
          mocks.adb
            .expects('execEmuConsoleCommand')
            .withArgs(sinon.match((cmd: string[]) => cmd[1] === 'set'))
            .exactly(swings + 1)
            .returns('');
          const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'Date']});
          const shaking = adb.shake({durationMs});
          await clock.tickAsync(swings * (apiLevel === 30 ? 900 : 150));
          await shaking;
        });
      }
      for (const [apiLevel, swings] of [
        [30, 16],
        [34, 20],
      ]) {
        it(`should swing ${swings} times of a given phase by default on API level ${apiLevel}`, async function () {
          mocks.adb.expects('getApiLevel').once().returns(apiLevel);
          mocks.adb
            .expects('execEmuConsoleCommand')
            .withExactArgs(['sensor', 'get', 'acceleration'])
            .once()
            .returns('acceleration = 0:9.8:0');
          mocks.adb
            .expects('execEmuConsoleCommand')
            .withArgs(sinon.match((cmd: string[]) => cmd[1] === 'set'))
            .exactly(swings + 1)
            .returns('');
          const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'Date']});
          const shaking = adb.shake({phaseMs: 100});
          await clock.tickAsync(swings * 100);
          await shaking;
        });
      }
      for (const opts of [{amplitude: 0}, {durationMs: 1.5}, {durationMs: 0}, {phaseMs: -1}]) {
        it(`should reject invalid options ${JSON.stringify(opts)}`, async function () {
          mocks.adb.expects('getApiLevel').once().returns(34);
          mocks.adb.expects('execEmuConsoleCommand').never();
          await assert.rejects(adb.shake(opts), TypeError);
        });
      }
    });
  });
});

describe('emulator files', function () {
  let root: string;
  const savedEnv = {...process.env};

  beforeEach(async function () {
    root = await tempDir.openDir();
  });

  afterEach(async function () {
    process.env.ANDROID_AVD_HOME = savedEnv.ANDROID_AVD_HOME;
    if (savedEnv.ANDROID_AVD_HOME === undefined) {
      delete process.env.ANDROID_AVD_HOME;
    }
    await fs.rimraf(root);
  });

  describe('getEmuVersionInfo', function () {
    it('reads the revision and the build id from the emulator package properties', async function () {
      await fs.mkdir(path.join(root, 'emulator'));
      await fs.writeFile(
        path.join(root, 'emulator', 'source.properties'),
        'Pkg.Desc=Android Emulator\nPkg.Revision=35.4.9\nPkg.BuildId=13025442\n',
      );
      const adb = new ADB({sdkRoot: root});
      assert.deepStrictEqual(await adb.getEmuVersionInfo(), {revision: '35.4.9', buildId: 13025442});
    });

    it('returns an empty object if the emulator package is not installed', async function () {
      const adb = new ADB({sdkRoot: root});
      assert.deepStrictEqual(await adb.getEmuVersionInfo(), {});
    });

    it('skips the properties that cannot be parsed', async function () {
      await fs.mkdir(path.join(root, 'emulator'));
      await fs.writeFile(path.join(root, 'emulator', 'source.properties'), 'Pkg.Revision=abc\n');
      const adb = new ADB({sdkRoot: root});
      assert.deepStrictEqual(await adb.getEmuVersionInfo(), {});
    });
  });

  describe('getEmuImageProperties', function () {
    it('parses the ini file of the given avd', async function () {
      await fs.writeFile(path.join(root, 'Pixel_9.ini'), 'avd.ini.encoding=UTF-8\ntarget=android-36\n');
      process.env.ANDROID_AVD_HOME = root;
      const props = await new ADB().getEmuImageProperties('Pixel_9');
      assert.strictEqual(props.target, 'android-36');
    });

    it('lists the available avds if the requested one is unknown', async function () {
      await fs.writeFile(path.join(root, 'Pixel_9.ini'), 'target=android-36\n');
      process.env.ANDROID_AVD_HOME = root;
      await assert.rejects(
        new ADB().getEmuImageProperties('nope'),
        /Cannot find 'nope' emulator\. Available avd names are: Pixel_9/,
      );
    });
  });
});
