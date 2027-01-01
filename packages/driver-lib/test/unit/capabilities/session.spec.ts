import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import sinon from 'sinon';

import {validateSessionCapabilities} from '../../../lib/capabilities/session.js';
import type {AndroidDriverCaps} from '../../../lib/capabilities/types.js';

describe('validateSessionCapabilities', function () {
  function toLog() {
    return {warn: sinon.spy(), errorWithException: sinon.spy((e: string | Error) => new Error(String(e)))};
  }
  function validate(caps: Record<string, string>, log = toLog()) {
    validateSessionCapabilities({platformName: 'Android', ...caps} as unknown as AndroidDriverCaps, log);
    return log;
  }

  it('should not warn about valid capabilities', function () {
    sinon.assert.notCalled(validate({app: '/app.apk', appPackage: 'io.appium'}).warn);
  });
  it('should warn about the deprecated remoteAdbHost', function () {
    sinon.assert.calledOnceWithMatch(validate({remoteAdbHost: 'lab.example'}).warn, /'remoteAdbHost' capability/);
  });
  it('should warn if both app and browserName are provided', function () {
    const log = validate({app: '/app.apk', browserName: 'Chrome'});
    sinon.assert.calledOnceWithMatch(log.warn, /'app' and a 'browserName'/);
  });
  it('should reject both appPackage and browserName', function () {
    assert.throws(() => validate({appPackage: 'io.appium', browserName: 'Chrome'}), /'appPackage' and a 'browserName'/);
  });
});
