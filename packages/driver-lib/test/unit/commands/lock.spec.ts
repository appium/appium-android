import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';
import type {TestContext} from 'node:test';

import {ADB} from 'appium-adb';
import * as asyncbox from 'asyncbox';
import sinon from 'sinon';

import {unlockWithOptions} from '../../../lib/commands/lock/exports.js';
import {
  validateUnlockCapabilities,
  encodePassword,
  stringKeyToArr,
  UNLOCK_WAIT_TIME,
  KEYCODE_NUMPAD_ENTER,
  getPatternKeyPosition,
  getPatternActions,
  pinUnlock,
  pinUnlockWithKeyEvent,
  passwordUnlock,
  patternUnlock,
  fingerprintUnlock,
  unlockWithAdbIfSupported,
  parseUserStateFromDumpsys,
  waitForUserUnlocked,
} from '../../../lib/commands/lock/helpers.js';
import * as lockHelpers from '../../../lib/commands/lock/helpers.js';
import {AndroidDriver} from '../../../lib/driver.js';
import type {AndroidDriverCaps} from '../../../lib/driver.js';

const HELPERS_PATH = '../../../lib/commands/lock/helpers.js';
const EXPORTS_PATH = '../../../lib/commands/lock/exports.js';

let importCounter = 0;
function importFresh(specifier: string) {
  return import(`${specifier}?mock=${importCounter++}`);
}

describe('Lock', function () {
  let driver: AndroidDriver;
  const sandbox = sinon.createSandbox();

  beforeEach(function () {
    const adb = new ADB();
    driver = new AndroidDriver();
    driver.adb = adb;
  });
  afterEach(function () {
    sandbox.verifyAndRestore();
  });

  describe('unlockWithOptions', function () {
    async function mockUnlockWithOptions(t: TestContext, helpersOverrides: Record<string, any>) {
      t.mock.module(HELPERS_PATH, {namedExports: {...lockHelpers, ...helpersOverrides}});
      return (await importFresh(EXPORTS_PATH)).unlockWithOptions;
    }

    it('should return if screen is already unlocked', async function () {
      sandbox.stub(driver.adb, 'isScreenLocked').withArgs().onFirstCall().resolves(false);
      sandbox.stub(driver.adb, 'getApiLevel').throws();
      sandbox.stub(driver.adb, 'startApp').throws();
      sandbox.stub(driver.adb, 'isLockManagementSupported').throws();
      await unlockWithOptions.bind(driver)({} as AndroidDriverCaps);
    });
    it('should start unlock app', async function () {
      sandbox.stub(driver.adb, 'isScreenLocked').onFirstCall().resolves(true);
      sandbox.stub(driver.adb, 'dismissKeyguard').onFirstCall();
      sandbox.stub(driver.adb, 'isLockManagementSupported').throws();
      await unlockWithOptions.bind(driver)({} as AndroidDriverCaps);
    });
    it('should wait until the keyguard is gone after dismissing a simple lock screen', async function () {
      const isScreenLocked = sandbox.stub(driver.adb, 'isScreenLocked');
      isScreenLocked.onCall(0).resolves(true);
      isScreenLocked.onCall(1).resolves(true);
      isScreenLocked.onCall(2).resolves(false);
      sandbox.stub(driver.adb, 'dismissKeyguard').onFirstCall();
      await unlockWithOptions.bind(driver)({} as AndroidDriverCaps);
      sinon.assert.callCount(isScreenLocked, 3);
    });
    it('should warn instead of failing if a simple lock screen stays locked after dismissing it', async function () {
      const isScreenLocked = sandbox.stub(driver.adb, 'isScreenLocked').resolves(true);
      sandbox.stub(driver.adb, 'dismissKeyguard').onFirstCall();
      const warn = sandbox.stub(driver.log, 'warn');
      await unlockWithOptions.bind(driver)({unlockSuccessTimeout: 0} as AndroidDriverCaps);
      sinon.assert.calledTwice(isScreenLocked);
      sinon.assert.calledOnce(warn);
    });
    it('should raise an error on undefined unlockKey when unlockType is defined', async function () {
      sandbox.stub(driver.adb, 'isScreenLocked').onFirstCall().resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').throws();
      await assert.rejects(unlockWithOptions.bind(driver)({unlockType: 'pin'} as AndroidDriverCaps));
    });
    it('should call pinUnlock if unlockType is pin with uiautomator strategy', async function (t) {
      sandbox.stub(driver.adb, 'isScreenLocked').onFirstCall().resolves(true);
      const isLockManagementSupported = sandbox.stub(driver.adb, 'isLockManagementSupported');
      const executeUnlockPlanStub = sandbox.stub();
      const mockedUnlockWithOptions = await mockUnlockWithOptions(t, {executeUnlockPlan: executeUnlockPlanStub});
      await mockedUnlockWithOptions.bind(driver)({
        unlockType: 'pin',
        unlockKey: '1111',
        unlockStrategy: 'uiautomator',
      } as AndroidDriverCaps);
      assert.strictEqual(isLockManagementSupported.called, false);
      assert.strictEqual(executeUnlockPlanStub.calledOnce, true);
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].kind, 'ui');
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].method, pinUnlock);
    });
    it('should call pinUnlock if unlockType is pin and lock management is unsupported', async function (t) {
      sandbox.stub(driver.adb, 'isScreenLocked').onFirstCall().resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onCall(0).resolves(false);
      const executeUnlockPlanStub = sandbox.stub();
      const mockedUnlockWithOptions = await mockUnlockWithOptions(t, {executeUnlockPlan: executeUnlockPlanStub});
      await mockedUnlockWithOptions.bind(driver)({
        unlockType: 'pin',
        unlockKey: '1111',
      } as AndroidDriverCaps);
      assert.strictEqual(executeUnlockPlanStub.calledOnce, true);
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].kind, 'ui');
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].method, pinUnlock);
    });
    it('should call pinUnlockWithKeyEvent if unlockType is pinWithKeyEvent', async function (t) {
      sandbox.stub(driver.adb, 'isScreenLocked').onCall(0).resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onCall(0).resolves(false);
      const executeUnlockPlanStub = sandbox.stub();
      const mockedUnlockWithOptions = await mockUnlockWithOptions(t, {executeUnlockPlan: executeUnlockPlanStub});
      await mockedUnlockWithOptions.bind(driver)({
        unlockType: 'pinWithKeyEvent',
        unlockKey: '1111',
      } as AndroidDriverCaps);
      assert.strictEqual(executeUnlockPlanStub.calledOnce, true);
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].kind, 'adb');
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].method, pinUnlockWithKeyEvent);
    });
    it('should call fastUnlock if unlockKey is provided', async function (t) {
      sandbox.stub(driver.adb, 'isScreenLocked').onCall(0).resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onCall(0).resolves(true);
      const executeUnlockPlanStub = sandbox.stub();
      const mockedUnlockWithOptions = await mockUnlockWithOptions(t, {executeUnlockPlan: executeUnlockPlanStub});
      await mockedUnlockWithOptions.bind(driver)({
        unlockKey: 'appium',
        unlockType: 'password',
      } as AndroidDriverCaps);
      assert.strictEqual(executeUnlockPlanStub.calledOnce, true);
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].kind, 'fast');
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].credential, 'appium');
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].credentialType, 'password');
    });
    it('should call passwordUnlock if unlockType is password', async function (t) {
      sandbox.stub(driver.adb, 'isScreenLocked').onCall(0).resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onCall(0).resolves(false);
      const executeUnlockPlanStub = sandbox.stub();
      const mockedUnlockWithOptions = await mockUnlockWithOptions(t, {executeUnlockPlan: executeUnlockPlanStub});
      await mockedUnlockWithOptions.bind(driver)({
        unlockType: 'password',
        unlockKey: 'appium',
      } as AndroidDriverCaps);
      assert.strictEqual(executeUnlockPlanStub.calledOnce, true);
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].kind, 'adb');
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].method, passwordUnlock);
    });
    it('should call patternUnlock if unlockType is pattern', async function (t) {
      sandbox.stub(driver.adb, 'isScreenLocked').onCall(0).resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onCall(0).resolves(false);
      const executeUnlockPlanStub = sandbox.stub();
      const mockedUnlockWithOptions = await mockUnlockWithOptions(t, {executeUnlockPlan: executeUnlockPlanStub});
      await mockedUnlockWithOptions.bind(driver)({
        unlockType: 'pattern',
        unlockKey: '123456789',
      } as AndroidDriverCaps);
      assert.strictEqual(executeUnlockPlanStub.calledOnce, true);
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].kind, 'ui');
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].method, patternUnlock);
    });
    it('should call fingerprintUnlock if unlockType is fingerprint', async function (t) {
      sandbox.stub(driver.adb, 'isScreenLocked').onCall(0).resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').throws();
      const executeUnlockPlanStub = sandbox.stub();
      const mockedUnlockWithOptions = await mockUnlockWithOptions(t, {executeUnlockPlan: executeUnlockPlanStub});
      await mockedUnlockWithOptions.bind(driver)({
        unlockType: 'fingerprint',
        unlockKey: '1111',
      } as AndroidDriverCaps);
      assert.strictEqual(executeUnlockPlanStub.calledOnce, true);
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].kind, 'adb');
      assert.strictEqual(executeUnlockPlanStub.firstCall.args[0].method, fingerprintUnlock);
    });
  });
  describe('validateUnlockCapabilities', function () {
    function toCaps(unlockType: string, unlockKey: string | undefined) {
      return {
        unlockType,
        unlockKey,
      };
    }

    it('should verify the unlock keys for pin/pinWithKeyEvent', function () {
      for (const invalidValue of [undefined, ' ', '1abc']) {
        assert.throws(() => validateUnlockCapabilities(toCaps('pin', invalidValue) as any));
        assert.throws(() => validateUnlockCapabilities(toCaps('pinWithKeyEvent', invalidValue) as any));
      }
      validateUnlockCapabilities(toCaps('pin', '1111') as any);
      validateUnlockCapabilities(toCaps('pinWithKeyEvent', '1111') as any);
    });
    it('should verify the unlock keys for fingerprint', function () {
      for (const invalidValue of [undefined, ' ', '1abc']) {
        assert.throws(() => validateUnlockCapabilities(toCaps('fingerprint', invalidValue) as any));
      }
      validateUnlockCapabilities(toCaps('fingerprint', '1') as any);
    });
    it('should verify the unlock keys for pattern', function () {
      for (const invalidValue of [undefined, '1abc', '', '1', '1213', '01234', ' ']) {
        assert.throws(() => validateUnlockCapabilities(toCaps('pattern', invalidValue) as any));
      }
      for (const validValue of ['1234', '123456789']) {
        validateUnlockCapabilities(toCaps('pattern', validValue) as any);
      }
    });
    it('should verify the unlock keys for password', function () {
      for (const invalidValue of [undefined, '123', '   ']) {
        assert.throws(() => validateUnlockCapabilities(toCaps('password', invalidValue) as any));
      }
      for (const validValue of ['121c3', 'appium', 'appium-android-driver', '@#$%&-+()*"\':;!?,_ ./~`|={}\\[]']) {
        validateUnlockCapabilities(toCaps('password', validValue) as any);
      }
    });
    it('should throw error if unlock type is invalid', function () {
      assert.throws(() => validateUnlockCapabilities(toCaps('invalid_unlock_type', '1') as any));
    });
  });
  describe('encodePassword', function () {
    it('should verify the password with blank space is encoded', function () {
      assert.strictEqual(encodePassword('a p p i u m'), 'a%sp%sp%si%su%sm');
      assert.strictEqual(encodePassword('   '), '%s%s%s');
    });
  });
  describe('stringKeyToArr', function () {
    it('should cast string keys to array', function () {
      assert.deepStrictEqual(stringKeyToArr('1234'), ['1', '2', '3', '4']);
      assert.deepStrictEqual(stringKeyToArr(' 1234 '), ['1', '2', '3', '4']);
      assert.deepStrictEqual(stringKeyToArr('1 2 3 4'), ['1', '2', '3', '4']);
      assert.deepStrictEqual(stringKeyToArr('1  2  3  4'), ['1', '2', '3', '4']);
    });
  });
  describe('fingerprintUnlock', function () {
    it('should be able to unlock device via fingerprint', async function (t) {
      const caps = {unlockKey: '123'} as AndroidDriverCaps;
      sandbox.stub(driver.adb, 'fingerprint').withArgs(caps.unlockKey).onFirstCall();
      const sleepStub = sandbox.stub();
      t.mock.module('asyncbox', {namedExports: {...asyncbox, sleep: sleepStub}});
      const {fingerprintUnlock} = await importFresh(HELPERS_PATH);
      await assert.doesNotReject(fingerprintUnlock.bind(driver)(caps));
      assert.strictEqual(sleepStub.calledWith(UNLOCK_WAIT_TIME), true);
    });
  });
  describe('pinUnlock', function () {
    const caps = {unlockKey: '13579'} as AndroidDriverCaps;
    const els = [
      {ELEMENT: 1},
      {ELEMENT: 2},
      {ELEMENT: 3},
      {ELEMENT: 4},
      {ELEMENT: 5},
      {ELEMENT: 6},
      {ELEMENT: 7},
      {ELEMENT: 8},
      {ELEMENT: 9},
    ];
    afterEach(function () {
      sandbox.verifyAndRestore();
    });
    it('should be able to unlock device using pin', async function (t) {
      sandbox.stub(driver.adb, 'dismissKeyguard').onFirstCall();
      sandbox
        .stub(driver, 'findElOrEls')
        .withArgs('id', 'com.android.systemui:id/digit_text', true as any)
        .resolves(els as any);
      sandbox.stub(driver.adb, 'isScreenLocked').resolves(true);
      sandbox.stub(driver.adb, 'keyevent').withArgs(66).onFirstCall();
      const getAttributeStub = sandbox.stub(driver, 'getAttribute');
      for (const e of els) {
        getAttributeStub.withArgs('text', e.ELEMENT as any).resolves(e.ELEMENT.toString());
      }
      const clickStub = sandbox.stub(driver, 'click');
      const sleepStub = sandbox.stub();
      t.mock.module('asyncbox', {namedExports: {...asyncbox, sleep: sleepStub}});
      const {pinUnlock} = await importFresh(HELPERS_PATH);

      await pinUnlock.bind(driver)(caps);

      assert.strictEqual(clickStub.getCall(0).args[0], 1);
      assert.strictEqual(clickStub.getCall(1).args[0], 3);
      assert.strictEqual(clickStub.getCall(2).args[0], 5);
      assert.strictEqual(clickStub.getCall(3).args[0], 7);
      assert.strictEqual(clickStub.getCall(4).args[0], 9);
      assert.strictEqual(sleepStub.calledWith(UNLOCK_WAIT_TIME), true);
    });
  });
  describe('passwordUnlock', function () {
    it('should be able to unlock device using password', async function (t) {
      const caps = {unlockKey: 'psswrd'} as any;
      sandbox.stub(driver.adb, 'dismissKeyguard').onFirstCall();
      sandbox
        .stub(driver.adb, 'shell')
        .withArgs(['input', 'text', caps.unlockKey])
        .withArgs(['input', 'keyevent', String(KEYCODE_NUMPAD_ENTER)]);
      sandbox.stub(driver.adb, 'isScreenLocked').resolves(true);
      sandbox.stub(driver.adb, 'keyevent').withArgs(66).onFirstCall();
      const sleepStub = sandbox.stub();
      t.mock.module('asyncbox', {namedExports: {...asyncbox, sleep: sleepStub}});
      const {passwordUnlock} = await importFresh(HELPERS_PATH);
      await passwordUnlock.bind(driver)(caps);
      assert.strictEqual(sleepStub.calledWith(UNLOCK_WAIT_TIME), true);
    });
  });
  describe('getPatternKeyPosition', function () {
    it('should verify pattern pin is aproximatelly to its position', function () {
      const pins = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function mapPins(pin) {
        return getPatternKeyPosition(pin, {x: 33, y: 323}, 137.6);
      });
      const cols = [101, 238, 375];
      const rows = [391, 528, 665];
      assert.ok(pins[0].x >= cols[0] - 5 && pins[0].x <= cols[0] + 5);
      assert.ok(pins[1].x >= cols[1] - 5 && pins[1].x <= cols[1] + 5);
      assert.ok(pins[2].x >= cols[2] - 5 && pins[2].x <= cols[2] + 5);
      assert.ok(pins[3].x >= cols[0] - 5 && pins[3].x <= cols[0] + 5);
      assert.ok(pins[4].x >= cols[1] - 5 && pins[4].x <= cols[1] + 5);
      assert.ok(pins[5].x >= cols[2] - 5 && pins[5].x <= cols[2] + 5);
      assert.ok(pins[6].x >= cols[0] - 5 && pins[6].x <= cols[0] + 5);
      assert.ok(pins[7].x >= cols[1] - 5 && pins[7].x <= cols[1] + 5);
      assert.ok(pins[8].x >= cols[2] - 5 && pins[8].x <= cols[2] + 5);
      assert.ok(pins[0].y >= rows[0] - 5 && pins[0].y <= rows[0] + 5);
      assert.ok(pins[1].y >= rows[0] - 5 && pins[1].y <= rows[0] + 5);
      assert.ok(pins[2].y >= rows[0] - 5 && pins[2].y <= rows[0] + 5);
      assert.ok(pins[3].y >= rows[1] - 5 && pins[3].y <= rows[1] + 5);
      assert.ok(pins[4].y >= rows[1] - 5 && pins[4].y <= rows[1] + 5);
      assert.ok(pins[5].y >= rows[1] - 5 && pins[5].y <= rows[1] + 5);
      assert.ok(pins[6].y >= rows[2] - 5 && pins[6].y <= rows[2] + 5);
      assert.ok(pins[7].y >= rows[2] - 5 && pins[7].y <= rows[2] + 5);
      assert.ok(pins[8].y >= rows[2] - 5 && pins[8].y <= rows[2] + 5);
    });
  });
  describe('getPatternActions', function () {
    it('should generate press, moveTo, relase gesture scheme to unlock by pattern', function () {
      const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
      const actions = getPatternActions(keys, {x: 0, y: 0}, 1);
      assert.deepStrictEqual(actions, [
        {
          type: 'pointer',
          id: 'patternUnlock',
          parameters: {
            pointerType: 'touch',
          },
          actions: [
            {type: 'pointerMove', duration: 1000, x: 1, y: 1},
            {type: 'pointerDown', button: 0},
            {type: 'pointerMove', duration: 1000, x: 2, y: 1},
            {type: 'pointerMove', duration: 1000, x: 3, y: 1},
            {type: 'pointerMove', duration: 1000, x: 1, y: 2},
            {type: 'pointerMove', duration: 1000, x: 2, y: 2},
            {type: 'pointerMove', duration: 1000, x: 3, y: 2},
            {type: 'pointerMove', duration: 1000, x: 1, y: 3},
            {type: 'pointerMove', duration: 1000, x: 2, y: 3},
            {type: 'pointerMove', duration: 1000, x: 3, y: 3},
            {type: 'pointerUp', button: 0},
          ],
        },
      ]);
    });
    it('should verify pattern gestures moves to non consecutives pins', function () {
      const keys = ['7', '2', '9', '8', '5', '6', '1', '4', '3'];
      const actions = getPatternActions(keys, {x: 0, y: 0}, 1);
      assert.deepStrictEqual(actions, [
        {
          type: 'pointer',
          id: 'patternUnlock',
          parameters: {
            pointerType: 'touch',
          },
          actions: [
            {type: 'pointerMove', duration: 1000, x: 1, y: 3},
            {type: 'pointerDown', button: 0},
            {type: 'pointerMove', duration: 1000, x: 2, y: 1},
            {type: 'pointerMove', duration: 1000, x: 3, y: 3},
            {type: 'pointerMove', duration: 1000, x: 2, y: 3},
            {type: 'pointerMove', duration: 1000, x: 2, y: 2},
            {type: 'pointerMove', duration: 1000, x: 3, y: 2},
            {type: 'pointerMove', duration: 1000, x: 1, y: 1},
            {type: 'pointerMove', duration: 1000, x: 1, y: 2},
            {type: 'pointerMove', duration: 1000, x: 3, y: 1},
            {type: 'pointerUp', button: 0},
          ],
        },
      ]);
    });
  });
  describe('patternUnlock', function () {
    const el = {ELEMENT: 1};
    const pos = {x: 10, y: 20};
    const size = {width: 300, height: 400};
    const caps = {unlockKey: '13579'} as AndroidDriverCaps;
    beforeEach(function () {
      sandbox.stub(driver.adb, 'dismissKeyguard').onFirstCall();
      sandbox
        .stub(driver, 'getLocation')
        .withArgs(el.ELEMENT as any)
        .resolves(pos);
      sandbox
        .stub(driver, 'getSize')
        .withArgs(el.ELEMENT as any)
        .resolves(size);
      sandbox.stub(driver, 'performActions').resolves();
    });
    it('should be able to unlock device using pattern', async function (t) {
      sandbox
        .stub(driver, 'findElOrEls')
        .withArgs('id', 'com.android.systemui:id/lockPatternView', false)
        .resolves(el as any);
      const sleepStub = sandbox.stub();
      t.mock.module('asyncbox', {namedExports: {...asyncbox, sleep: sleepStub}});
      const {patternUnlock} = await importFresh(HELPERS_PATH);
      await patternUnlock.bind(driver)(caps);
      assert.strictEqual(sleepStub.calledWith(UNLOCK_WAIT_TIME), true);
    });
  });

  describe('unlockWithAdbIfSupported', function () {
    it('should return false without calling adb when no unlock credentials are set', async function () {
      const isScreenLocked = sandbox.stub(driver.adb, 'isScreenLocked');
      const result = await unlockWithAdbIfSupported.bind(driver)({} as AndroidDriverCaps);
      assert.strictEqual(result, false);
      assert.strictEqual(isScreenLocked.called, false);
    });

    it('should return false when screen is already unlocked', async function () {
      sandbox.stub(driver.adb, 'isScreenLocked').onFirstCall().resolves(false);
      const isLockManagementSupported = sandbox.stub(driver.adb, 'isLockManagementSupported');
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'pin',
        unlockKey: '1234',
      } as AndroidDriverCaps);
      assert.strictEqual(result, false);
      assert.strictEqual(isLockManagementSupported.called, false);
    });

    it('should use fastUnlock when lock management is supported', async function () {
      const isScreenLocked = sandbox.stub(driver.adb, 'isScreenLocked');
      isScreenLocked.onFirstCall().resolves(true);
      isScreenLocked.onSecondCall().resolves(false);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onFirstCall().resolves(true);
      sandbox.stub(driver.adb, 'isLockEnabled').resolves(true);
      const clearLockCredential = sandbox.stub(driver.adb, 'clearLockCredential').resolves();
      sandbox.stub(driver.adb, 'cycleWakeUp').resolves();
      sandbox.stub(driver.adb, 'dismissKeyguard').resolves();
      const setLockCredential = sandbox.stub(driver.adb, 'setLockCredential').resolves();
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'pin',
        unlockKey: '1234',
      } as AndroidDriverCaps);
      assert.strictEqual(result, true);
      assert.strictEqual(clearLockCredential.calledOnceWithExactly('1234'), true);
      assert.strictEqual(setLockCredential.calledOnceWithExactly('pin', '1234'), true);
      assert.strictEqual(isScreenLocked.calledTwice, true);
    });

    it('should use ADB pinUnlockWithKeyEvent for pin unlock when lock management is unsupported', async function () {
      const isScreenLocked = sandbox.stub(driver.adb, 'isScreenLocked');
      isScreenLocked.onCall(0).resolves(true);
      isScreenLocked.onCall(1).resolves(false);
      isScreenLocked.onCall(2).resolves(false);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onFirstCall().resolves(false);
      sandbox.stub(driver.adb, 'dismissKeyguard').resolves();
      const shell = sandbox.stub(driver.adb, 'shell').resolves('');
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'pin',
        unlockKey: '12',
      } as AndroidDriverCaps);
      assert.strictEqual(result, true);
      assert.strictEqual(shell.calledWithExactly(['input', 'keyevent', '8']), true);
      assert.strictEqual(shell.calledWithExactly(['input', 'keyevent', '9']), true);
    });

    it('should use ADB passwordUnlock when lock management is unsupported', async function () {
      const isScreenLocked = sandbox.stub(driver.adb, 'isScreenLocked');
      isScreenLocked.onCall(0).resolves(true);
      isScreenLocked.onCall(1).resolves(false);
      isScreenLocked.onCall(2).resolves(false);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onFirstCall().resolves(false);
      sandbox.stub(driver.adb, 'dismissKeyguard').resolves();
      const shell = sandbox.stub(driver.adb, 'shell').resolves('');
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'password',
        unlockKey: 'appium',
      } as AndroidDriverCaps);
      assert.strictEqual(result, true);
      assert.strictEqual(shell.calledWithExactly(['input', 'text', 'appium']), true);
      assert.strictEqual(shell.calledWithExactly(['input', 'keyevent', String(KEYCODE_NUMPAD_ENTER)]), true);
    });

    it('should use ADB fingerprintUnlock without checking lock management', async function () {
      const isScreenLocked = sandbox.stub(driver.adb, 'isScreenLocked');
      isScreenLocked.onCall(0).resolves(true);
      isScreenLocked.onCall(1).resolves(false);
      const isLockManagementSupported = sandbox.stub(driver.adb, 'isLockManagementSupported');
      const fingerprint = sandbox.stub(driver.adb, 'fingerprint').resolves();
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'fingerprint',
        unlockKey: '1111',
      } as AndroidDriverCaps);
      assert.strictEqual(result, true);
      assert.strictEqual(isLockManagementSupported.called, false);
      assert.strictEqual(fingerprint.calledOnceWithExactly('1111'), true);
    });

    it('should use ADB pinUnlockWithKeyEvent when unlockStrategy is uiautomator', async function () {
      const isScreenLocked = sandbox.stub(driver.adb, 'isScreenLocked');
      isScreenLocked.onCall(0).resolves(true);
      isScreenLocked.onCall(1).resolves(false);
      isScreenLocked.onCall(2).resolves(false);
      const isLockManagementSupported = sandbox.stub(driver.adb, 'isLockManagementSupported');
      const clearLockCredential = sandbox.stub(driver.adb, 'clearLockCredential');
      sandbox.stub(driver.adb, 'dismissKeyguard').resolves();
      const shell = sandbox.stub(driver.adb, 'shell').resolves('');
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'pinWithKeyEvent',
        unlockKey: '12',
        unlockStrategy: 'uiautomator',
      } as AndroidDriverCaps);
      assert.strictEqual(result, true);
      assert.strictEqual(isLockManagementSupported.called, false);
      assert.strictEqual(clearLockCredential.called, false);
      assert.strictEqual(shell.calledWithExactly(['input', 'keyevent', '8']), true);
      assert.strictEqual(shell.calledWithExactly(['input', 'keyevent', '9']), true);
    });

    it('should propagate verifyUnlock failure when device remains locked', async function () {
      sandbox.stub(driver.adb, 'isScreenLocked').resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onFirstCall().resolves(true);
      sandbox.stub(driver.adb, 'isLockEnabled').resolves(true);
      const clearLockCredential = sandbox.stub(driver.adb, 'clearLockCredential').resolves();
      sandbox.stub(driver.adb, 'cycleWakeUp').resolves();
      sandbox.stub(driver.adb, 'dismissKeyguard').resolves();
      sandbox.stub(driver.adb, 'setLockCredential').resolves();
      await assert.rejects(
        unlockWithAdbIfSupported.bind(driver)({
          unlockType: 'pin',
          unlockKey: '1234',
          unlockSuccessTimeout: 0,
        } as AndroidDriverCaps),
        /The device has failed to be unlocked/,
      );
      assert.strictEqual(clearLockCredential.calledOnce, true);
    });

    it('should defer pin unlock when unlockStrategy is uiautomator', async function () {
      sandbox.stub(driver.adb, 'isScreenLocked').onFirstCall().resolves(true);
      const isLockManagementSupported = sandbox.stub(driver.adb, 'isLockManagementSupported');
      const dismissKeyguard = sandbox.stub(driver.adb, 'dismissKeyguard');
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'pin',
        unlockKey: '1234',
        unlockStrategy: 'uiautomator',
      } as AndroidDriverCaps);
      assert.strictEqual(result, false);
      assert.strictEqual(isLockManagementSupported.called, false);
      assert.strictEqual(dismissKeyguard.called, false);
    });

    it('should defer pattern unlock when lock management is unsupported', async function () {
      sandbox.stub(driver.adb, 'isScreenLocked').onFirstCall().resolves(true);
      sandbox.stub(driver.adb, 'isLockManagementSupported').onFirstCall().resolves(false);
      const dismissKeyguard = sandbox.stub(driver.adb, 'dismissKeyguard');
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'pattern',
        unlockKey: '1234',
      } as AndroidDriverCaps);
      assert.strictEqual(result, false);
      assert.strictEqual(dismissKeyguard.called, false);
    });

    it('should defer pattern unlock when unlockStrategy is uiautomator', async function () {
      sandbox.stub(driver.adb, 'isScreenLocked').onFirstCall().resolves(true);
      const isLockManagementSupported = sandbox.stub(driver.adb, 'isLockManagementSupported');
      const dismissKeyguard = sandbox.stub(driver.adb, 'dismissKeyguard');
      const result = await unlockWithAdbIfSupported.bind(driver)({
        unlockType: 'pattern',
        unlockKey: '1234',
        unlockStrategy: 'uiautomator',
      } as AndroidDriverCaps);
      assert.strictEqual(result, false);
      assert.strictEqual(isLockManagementSupported.called, false);
      assert.strictEqual(dismissKeyguard.called, false);
    });
  });

  describe('parseUserStateFromDumpsys', function () {
    const multiUserDump = [
      'Users:',
      '  UserInfo{0:Owner:c13} serialNo=0 isPrimary=true',
      '    Type: android.os.usertype.full.SYSTEM',
      '    State: RUNNING_LOCKED',
      '  UserInfo{10:Work profile:1030} serialNo=10',
      '    Type: android.os.usertype.profile.MANAGED',
      '    State: RUNNING_UNLOCKED',
      'Device policy:',
      '  State: RUNNING_UNLOCKED',
    ].join('\n');

    it('should return only the specified user state and ignore other users or sections', function () {
      assert.strictEqual(parseUserStateFromDumpsys(multiUserDump, '0'), 'locked');
      assert.strictEqual(parseUserStateFromDumpsys(multiUserDump, '10'), 'unlocked');
      assert.strictEqual(parseUserStateFromDumpsys(multiUserDump, '1'), 'unavailable');
    });

    it('should stop at the end of a user block when State is absent', function () {
      const legacyDump = [
        'Users:',
        '  UserInfo{0:Owner:13} serialNo=0',
        '  UserInfo{10:Secondary:10} serialNo=10',
        '    State: RUNNING_UNLOCKED',
      ].join('\n');
      assert.strictEqual(parseUserStateFromDumpsys(legacyDump, '0'), 'unavailable');
      assert.strictEqual(parseUserStateFromDumpsys(legacyDump, '10'), 'unlocked');
    });
  });

  describe('waitForUserUnlocked', function () {
    it('should return immediately when current user is RUNNING_UNLOCKED', async function () {
      const shell = sandbox.stub(driver.adb, 'shell');
      shell.withArgs(['am', 'get-current-user']).resolves('0\n');
      shell
        .withArgs(['dumpsys', 'user'])
        .resolves('Users:\n  UserInfo{0:Owner:c13} serialNo=0\n    State: RUNNING_UNLOCKED\n');
      const verifyLockCredential = sandbox.stub(driver.adb, 'verifyLockCredential');
      const warn = sandbox.stub(driver.log, 'warn');
      await waitForUserUnlocked.bind(driver)(100, 10, '1234');
      assert.strictEqual(shell.calledTwice, true);
      assert.strictEqual(verifyLockCredential.called, false);
      assert.strictEqual(warn.called, false);
    });

    it('should poll only the current user block and ignore another unlocked user', async function () {
      const shell = sandbox.stub(driver.adb, 'shell');
      shell.withArgs(['am', 'get-current-user']).resolves('10\n');
      const dumpsysStub = shell.withArgs(['dumpsys', 'user']);
      dumpsysStub
        .onCall(0)
        .resolves(
          'Users:\n  UserInfo{0:System:c13}\n    State: RUNNING_UNLOCKED\n  UserInfo{10:Main:413}\n    State: RUNNING_UNLOCKING\n',
        );
      dumpsysStub
        .onCall(1)
        .resolves(
          'Users:\n  UserInfo{0:System:c13}\n    State: RUNNING_UNLOCKED\n  UserInfo{10:Main:413}\n    State: RUNNING_UNLOCKED\n',
        );
      const warn = sandbox.stub(driver.log, 'warn');
      await waitForUserUnlocked.bind(driver)(500, 10);
      assert.strictEqual(dumpsysStub.calledTwice, true);
      assert.strictEqual(warn.called, false);
    });

    it('should invoke verifyLockCredential once when current user remains RUNNING_LOCKED', async function () {
      const shell = sandbox.stub(driver.adb, 'shell');
      shell.withArgs(['am', 'get-current-user']).resolves('0\n');
      const dumpsysStub = shell.withArgs(['dumpsys', 'user']);
      dumpsysStub.onCall(0).resolves('Users:\n  UserInfo{0:Owner:c13}\n    State: RUNNING_LOCKED\n');
      dumpsysStub.onCall(1).resolves('Users:\n  UserInfo{0:Owner:c13}\n    State: RUNNING_UNLOCKING\n');
      dumpsysStub.onCall(2).resolves('Users:\n  UserInfo{0:Owner:c13}\n    State: RUNNING_UNLOCKED\n');
      sandbox.stub(driver.adb, 'isLockManagementSupported').resolves(true);
      const verifyLockCredential = sandbox.stub(driver.adb, 'verifyLockCredential').resolves(true);
      const warn = sandbox.stub(driver.log, 'warn');
      await waitForUserUnlocked.bind(driver)(500, 10, '1234');
      assert.strictEqual(verifyLockCredential.calledOnceWithExactly('1234'), true);
      assert.strictEqual(dumpsysStub.calledThrice, true);
      assert.strictEqual(warn.called, false);
    });

    it('should fall back safely when user unlock state is unavailable on older APIs', async function () {
      const shell = sandbox.stub(driver.adb, 'shell');
      shell.withArgs(['am', 'get-current-user']).resolves('0\n');
      shell.withArgs(['dumpsys', 'user']).resolves('Users:\n  UserInfo{0:Owner:13} serialNo=0\n');
      const warn = sandbox.stub(driver.log, 'warn');
      await waitForUserUnlocked.bind(driver)(500, 10);
      assert.strictEqual(shell.calledTwice, true);
      assert.strictEqual(warn.called, false);
    });

    it('should fall back safely when am get-current-user or dumpsys queries fail', async function () {
      sandbox.stub(driver.adb, 'shell').rejects(new Error('adb shell failed'));
      const warn = sandbox.stub(driver.log, 'warn');
      await waitForUserUnlocked.bind(driver)(500, 10);
      assert.strictEqual(warn.called, false);
    });

    it('should warn and continue when waiting for user unlock times out', async function () {
      const shell = sandbox.stub(driver.adb, 'shell');
      shell.withArgs(['am', 'get-current-user']).resolves('0\n');
      shell.withArgs(['dumpsys', 'user']).resolves('Users:\n  UserInfo{0:Owner:c13}\n    State: RUNNING_UNLOCKING\n');
      const warn = sandbox.stub(driver.log, 'warn');
      await waitForUserUnlocked.bind(driver)(25, 10);
      assert.strictEqual(warn.calledOnce, true);
      assert.match(warn.firstCall.args[0], /Timed out after 25ms/);
    });
  });
});
