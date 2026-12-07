import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {AndroidDriver} from '../../lib/driver.js';
import {executeMethodMap} from '../../lib/execute-method-map.js';
import {newMethodMap} from '../../lib/method-map.js';

const SUBCLASS_ONLY_COMMANDS = new Set(['getOrientation', 'setOrientation', 'getRotation', 'setRotation', 'keyevent']);

describe('driver method maps', function () {
  it('attaches executeMethodMap and newMethodMap to AndroidDriver', function () {
    assert.strictEqual(AndroidDriver.executeMethodMap, executeMethodMap);
    assert.strictEqual(AndroidDriver.newMethodMap, newMethodMap);
  });

  it('maps every executeMethodMap entry to a method on AndroidDriver.prototype', function () {
    const prototype = AndroidDriver.prototype as unknown as Record<string, unknown>;
    const missing: string[] = [];

    for (const [methodName, spec] of Object.entries(executeMethodMap)) {
      if (typeof prototype[spec.command] !== 'function') {
        missing.push(`${methodName} -> ${spec.command}`);
      }
    }

    assert.deepStrictEqual(missing, []);
  });

  it('maps every base newMethodMap entry to a method on AndroidDriver.prototype', function () {
    const prototype = AndroidDriver.prototype as unknown as Record<string, unknown>;
    const missing = new Set<string>();

    for (const methods of Object.values(newMethodMap)) {
      for (const spec of Object.values(methods)) {
        if (spec && typeof spec === 'object' && 'command' in spec && typeof prototype[spec.command] !== 'function') {
          missing.add(spec.command);
        }
      }
    }

    assert.deepStrictEqual(missing, SUBCLASS_ONLY_COMMANDS);
  });

  it('builds keycode arguments cleanly in payloadParams.makeArgs', function () {
    const pressKeycode = newMethodMap['/session/:sessionId/appium/device/press_keycode'].POST;
    const longPressKeycode = newMethodMap['/session/:sessionId/appium/device/long_press_keycode'].POST;

    assert.deepStrictEqual(pressKeycode.payloadParams.makeArgs({keycode: 66}), [66, undefined, undefined]);
    assert.deepStrictEqual(pressKeycode.payloadParams.makeArgs({keycode: 66, metastate: 1, flags: 2}), [66, 1, 2]);
    assert.deepStrictEqual(longPressKeycode.payloadParams.makeArgs({keycode: 4, metastate: 8, flags: 16}), [4, 8, 16]);
  });
});
