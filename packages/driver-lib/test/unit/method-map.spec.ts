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
    const unexpectedMissing: string[] = [];

    for (const methods of Object.values(newMethodMap)) {
      for (const spec of Object.values(methods)) {
        if (
          spec &&
          typeof spec === 'object' &&
          'command' in spec &&
          !SUBCLASS_ONLY_COMMANDS.has(spec.command) &&
          typeof prototype[spec.command] !== 'function'
        ) {
          unexpectedMissing.push(spec.command);
        }
      }
    }

    assert.deepStrictEqual(unexpectedMissing, []);

    const implementedAllowlistEntries = [...SUBCLASS_ONLY_COMMANDS].filter(
      (command) => typeof prototype[command] === 'function',
    );
    assert.deepStrictEqual(implementedAllowlistEntries, []);
  });
});
