import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {imap} from '../../lib/commands/utf7.js';

describe('utf7', function () {
  describe('imap', function () {
    it('should encode the RFC 3501 example', function () {
      assert.strictEqual(imap.encode('~peter/mail/台北/日本語'), '~peter/mail/&U,BTFw-/&ZeVnLIqe-');
    });

    it('should escape the ampersand and keep other printable ASCII characters', function () {
      assert.strictEqual(imap.encode('a & b+c ~!'), 'a &- b+c ~!');
      assert.strictEqual(imap.encode('\t\n'), '&AAkACg-');
    });

    it('should decode the RFC 3501 example', function () {
      assert.strictEqual(imap.decode('~peter/mail/&U,BTFw-/&ZeVnLIqe-'), '~peter/mail/台北/日本語');
      assert.strictEqual(imap.decode('a &- b'), 'a & b');
    });

    it('should round-trip text typed via the Unicode IME', function () {
      for (const str of ['P@ss & üñîçødé', '\u{1F600}\u{1F44D}', 'ﯠあ', '&&']) {
        assert.strictEqual(imap.decode(imap.encode(str)), str);
      }
    });
  });
});
