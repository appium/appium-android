import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {globToRegExp} from '../../lib/aab/glob.js';

const matches = (glob: string, input: string) => globToRegExp(glob).test(input);

describe('aab globToRegExp', function () {
  it('matches the bundletool default BundleConfig globs', function () {
    assert.ok(matches('**.[aA][mM][rR]', 'res/raw/a.AMR'));
    assert.ok(matches('**.3[gG][pP][pP]2', 'assets/x/clip.3gpp2'));
    assert.ok(!matches('**.[gG][iI][fF]', 'res/raw/a.png'));
  });

  it('does not let * cross a directory boundary', function () {
    assert.ok(matches('assets/*.txt', 'assets/a.txt'));
    assert.ok(!matches('assets/*.txt', 'assets/dir/a.txt'));
    assert.ok(matches('assets/**.txt', 'assets/dir/a.txt'));
  });

  it('supports ?, groups and negated sets', function () {
    assert.ok(matches('a?c', 'abc'));
    assert.ok(matches('lib/{arm64-v8a,x86}/*.so', 'lib/x86/libfoo.so'));
    assert.ok(!matches('lib/{arm64-v8a,x86}/*.so', 'lib/mips/libfoo.so'));
    assert.ok(matches('a[!b]c', 'axc'));
    assert.ok(!matches('a[!b]c', 'abc'));
  });

  it('escapes regexp special characters', function () {
    assert.ok(matches('a.b', 'a.b'));
    assert.ok(!matches('a.b', 'axb'));
    assert.ok(matches('a\\*b', 'a*b'));
  });

  it('must match the whole path', function () {
    assert.ok(!matches('foo', 'foo/bar'));
    assert.ok(!matches('bar', 'foo/bar'));
  });

  it('rejects malformed globs', function () {
    for (const glob of ['a\\', '[abc', 'a]', '{a,b', 'a}', '{a,{b}}', '[]', 'a[/]b']) {
      assert.throws(() => globToRegExp(glob), /Invalid glob/, glob);
    }
  });
});
