import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {ADB} from '../../lib/adb.js';

type State = {isKeyboardShown: boolean; canCloseKeyboard: boolean};
const SHOWN: State = {isKeyboardShown: true, canCloseKeyboard: true};
const HIDDEN: State = {isKeyboardShown: false, canCloseKeyboard: false};
const STALE: State = {isKeyboardShown: true, canCloseKeyboard: false};
const KEYCODE_BACK = 4;
const KEYCODE_ESC = 111;

describe('hideKeyboard', function () {
  let sandbox: sinon.SinonSandbox;
  let adb: ADB;
  let keyevent: sinon.SinonStub;
  let isSoftKeyboardPresent: sinon.SinonStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    adb = new ADB();
    keyevent = sandbox.stub(adb, 'keyevent').resolves();
    isSoftKeyboardPresent = sandbox.stub(adb, 'isSoftKeyboardPresent');
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('does nothing if the keyboard is hidden', async function () {
    isSoftKeyboardPresent.resolves(HIDDEN);
    assert.equal(await adb.hideKeyboard(), false);
    assert.equal(keyevent.callCount, 0);
  });

  it('sends only BACK if it hides the keyboard', async function () {
    isSoftKeyboardPresent.callsFake(async () => (keyevent.called ? HIDDEN : SHOWN));
    assert.equal(await adb.hideKeyboard(), true);
    assert.deepEqual(keyevent.args, [[KEYCODE_BACK]]);
  });

  it('falls back to ESC if BACK does not hide the keyboard', async function () {
    isSoftKeyboardPresent.callsFake(async () => (keyevent.calledWith(KEYCODE_ESC) ? HIDDEN : SHOWN));
    assert.equal(await adb.hideKeyboard(1), true);
    assert.deepEqual(keyevent.args, [[KEYCODE_BACK], [KEYCODE_ESC]]);
  });

  it('does not send the second key if the input view is already gone', async function () {
    isSoftKeyboardPresent.callsFake(async () => (keyevent.called ? STALE : SHOWN));
    await assert.rejects(adb.hideKeyboard(1), /cannot be hidden/);
    assert.deepEqual(keyevent.args, [[KEYCODE_BACK]]);
  });

  it('rethrows state polling errors instead of sending another key', async function () {
    isSoftKeyboardPresent.callsFake(async () => {
      if (keyevent.called) {
        throw new Error('adb failure');
      }
      return SHOWN;
    });
    await assert.rejects(adb.hideKeyboard(1), /adb failure/);
    assert.deepEqual(keyevent.args, [[KEYCODE_BACK]]);
  });

  it('does not send ESC first if the input view appears while polling', async function () {
    let calls = 0;
    isSoftKeyboardPresent.callsFake(async () => {
      if (keyevent.called) {
        return HIDDEN;
      }
      return calls++ === 0 ? STALE : SHOWN;
    });
    assert.equal(await adb.hideKeyboard(1), true);
    assert.deepEqual(keyevent.args, [[KEYCODE_BACK]]);
  });
});
