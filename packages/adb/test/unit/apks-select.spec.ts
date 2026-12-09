import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';
import {fileURLToPath} from 'node:url';

import {create, fromBinary} from '@bufbuild/protobuf';

import {IncompatibleDeviceError, UnsupportedApksFeatureError} from '../../lib/apks/errors.js';
import {localeToLanguage, selectBestDensity} from '../../lib/apks/matchers.js';
import {BuildApksResultSchema} from '../../lib/apks/proto/commands_pb.js';
import {selectApks} from '../../lib/apks/select.js';
import {SYNTHETIC_TOCS, type SpecInit, makeSpec} from '../support/synthetic-apks.js';

// Compiled to build/test/unit, the fixtures stay in the sources
const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test/fixtures/apks');

interface OracleEntry {
  spec: SpecInit;
  apks?: string[];
  error?: string;
}
const oracle = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'oracle.json'), 'utf8')) as {
  bundletool: string;
  fixtures: Record<string, Record<string, OracleEntry>>;
};

function loadToc(fixture: string) {
  return fixture === 'apidemos'
    ? fromBinary(BuildApksResultSchema, fs.readFileSync(path.join(FIXTURES, 'apidemos-toc.pb')))
    : SYNTHETIC_TOCS[fixture]();
}

describe('selectApks (differential vs bundletool 1.18.3 extract-apks)', function () {
  for (const [fixture, entries] of Object.entries(oracle.fixtures)) {
    describe(fixture, function () {
      const toc = loadToc(fixture);
      for (const [specName, entry] of Object.entries(entries)) {
        const title = `${specName}: sdk=${entry.spec.sdkVersion} abis=${entry.spec.supportedAbis} dpi=${entry.spec.screenDensity}`;
        it(title, function () {
          const spec = makeSpec(entry.spec);
          if (entry.error) {
            assert.throws(
              () => selectApks(toc, spec),
              (e: Error) => e instanceof IncompatibleDeviceError || /at most one matching variant/.test(e.message),
              `bundletool fails with: ${entry.error}`,
            );
            return;
          }
          const actual = selectApks(toc, spec)
            .map(({path: apkPath}) => path.basename(apkPath))
            .sort();
          assert.deepEqual(actual, entry.apks);
        });
      }
    });
  }
});

describe('selectApks unsupported features', function () {
  it('rejects local testing bundles', function () {
    const toc = create(BuildApksResultSchema, {localTestingInfo: {enabled: true}});
    assert.throws(() => selectApks(toc, makeSpec(baseSpec)), UnsupportedApksFeatureError);
  });

  it('rejects device tier targeting', function () {
    const toc = create(BuildApksResultSchema, {
      variant: [
        {
          apkSet: [
            {
              moduleMetadata: {name: 'base'},
              apkDescription: [{path: 'a.apk', targeting: {deviceTierTargeting: {value: [{value: 1}]}}}],
            },
          ],
        },
      ],
    });
    assert.throws(() => selectApks(toc, makeSpec(baseSpec)), /device tier targeting/);
  });
});

const baseSpec: SpecInit = {
  sdkVersion: 34,
  supportedAbis: ['arm64-v8a'],
  supportedLocales: ['en-US'],
  screenDensity: 420,
};

describe('density selection', function () {
  it('follows the framework rule that scaling down is 2x better than scaling up', function () {
    assert.equal(selectBestDensity([160, 240, 320, 480], 420), 480);
    assert.equal(selectBestDensity([160, 240, 320, 480], 380), 480);
    assert.equal(selectBestDensity([160, 240, 320, 480], 350), 320);
  });
  it('treats default/any density as mdpi', function () {
    assert.equal(selectBestDensity([120, 160, 240], 0), 160);
  });
});

describe('localeToLanguage', function () {
  it('uses legacy Java language codes', function () {
    assert.equal(localeToLanguage('he-IL'), 'iw');
    assert.equal(localeToLanguage('id'), 'in');
    assert.equal(localeToLanguage('en-US'), 'en');
    assert.equal(localeToLanguage('b+sr+Latn'), '');
  });
});
