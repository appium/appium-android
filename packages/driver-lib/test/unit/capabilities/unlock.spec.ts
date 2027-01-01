import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {validateUnlockCapabilities} from '../../../lib/capabilities/unlock.js';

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
