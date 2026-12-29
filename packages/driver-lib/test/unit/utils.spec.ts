import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {parseArray} from '../../lib/utils.js';

describe('Utils', function () {
  describe('#parseArray', function () {
    it('should parse array string to array', function () {
      assert.deepStrictEqual(parseArray('["a", "b", "c"]'), ['a', 'b', 'c']);
    });
    it('should parse a simple string to one item array', function () {
      assert.deepStrictEqual(parseArray('abc'), ['abc']);
    });
    it('should return an array as is', function () {
      assert.deepStrictEqual(parseArray(['a', 'b']), ['a', 'b']);
    });
    it('should reject an array with an item that is not a string', function () {
      assert.throws(() => parseArray([1, false]), /all array items must be strings/);
    });
    it('should reject a JSON array string with an item that is not a string', function () {
      assert.throws(() => parseArray('["a", 1]'), /all array items must be strings/);
    });
  });
});
