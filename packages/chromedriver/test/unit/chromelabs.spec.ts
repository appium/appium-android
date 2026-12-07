import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
  parseKnownGoodVersionsWithDownloadsJson,
  parseLatestKnownGoodVersionsJson,
} from '../../lib/storage-client/chromelabs.js';

const CDN = 'https://storage.googleapis.com/chrome-for-testing-public';

function downloadEntry(version: string, platform: string) {
  return {platform, url: `${CDN}/${version}/${platform}/chromedriver-${platform}.zip`};
}

describe('ChromelabsStorageClient', function () {
  describe('parseKnownGoodVersionsWithDownloadsJson', function () {
    it('should map every chromedriver download to its os details', function () {
      const json = JSON.stringify({
        timestamp: '2023-07-28T13:09:17.042Z',
        versions: [
          {
            version: '115.0.5790.102',
            revision: '1148114',
            downloads: {
              chrome: [{platform: 'linux64', url: `${CDN}/115.0.5790.102/linux64/chrome-linux64.zip`}],
              chromedriver: ['linux64', 'mac-arm64', 'mac-x64', 'win32', 'win64'].map((p) =>
                downloadEntry('115.0.5790.102', p),
              ),
            },
          },
        ],
      });
      const mapping = parseKnownGoodVersionsWithDownloadsJson(json);
      assert.deepStrictEqual(mapping['115.0.5790.102/chromedriver-mac-arm64.zip'], {
        url: `${CDN}/115.0.5790.102/mac-arm64/chromedriver-mac-arm64.zip`,
        etag: null,
        version: '115.0.5790.102',
        minBrowserVersion: '115',
        os: {name: 'mac', arch: '64', cpu: 'arm'},
      });
      const os = (name: string, arch: string, cpu: string) => ({name, arch, cpu});
      assert.deepStrictEqual(Object.fromEntries(Object.entries(mapping).map(([key, details]) => [key, details.os])), {
        '115.0.5790.102/chromedriver-linux64.zip': os('linux', '64', 'intel'),
        '115.0.5790.102/chromedriver-mac-arm64.zip': os('mac', '64', 'arm'),
        '115.0.5790.102/chromedriver-mac-x64.zip': os('mac', '64', 'intel'),
        '115.0.5790.102/chromedriver-win32.zip': os('win', '32', 'intel'),
        '115.0.5790.102/chromedriver-win64.zip': os('win', '64', 'intel'),
      });
    });

    it('should keep entries of different versions apart', function () {
      const json = JSON.stringify({
        versions: ['113.0.5672.63', '114.0.5735.90'].map((version) => ({
          version,
          downloads: {chromedriver: [downloadEntry(version, 'linux64')]},
        })),
      });
      const mapping = parseKnownGoodVersionsWithDownloadsJson(json);
      assert.deepStrictEqual(Object.keys(mapping), [
        '113.0.5672.63/chromedriver-linux64.zip',
        '114.0.5735.90/chromedriver-linux64.zip',
      ]);
      assert.strictEqual(mapping['113.0.5672.63/chromedriver-linux64.zip'].minBrowserVersion, '113');
      assert.strictEqual(mapping['114.0.5735.90/chromedriver-linux64.zip'].version, '114.0.5735.90');
    });

    it('should skip versions without chromedriver downloads or with invalid version', function () {
      const json = JSON.stringify({
        versions: [
          {
            version: '113.0.5672.0',
            revision: '1121455',
            downloads: {chrome: [downloadEntry('113.0.5672.0', 'linux64')]},
          },
          {version: '113.0.5672.1'},
          {version: 'not-a-version', downloads: {chromedriver: [downloadEntry('not-a-version', 'linux64')]}},
          {version: '116.0.5845.96', downloads: {chromedriver: [downloadEntry('116.0.5845.96', 'win64')]}},
        ],
      });
      assert.deepStrictEqual(Object.keys(parseKnownGoodVersionsWithDownloadsJson(json)), [
        '116.0.5845.96/chromedriver-win64.zip',
      ]);
    });

    it('should skip download entries with missing url or invalid platform', function () {
      const json = JSON.stringify({
        versions: [
          {
            version: '116.0.5845.96',
            downloads: {
              chromedriver: [
                null,
                {platform: 'linux64'},
                {url: `${CDN}/116.0.5845.96/mac-x64/chromedriver-mac-x64.zip`},
                {platform: '64bit', url: `${CDN}/116.0.5845.96/64bit/chromedriver-64bit.zip`},
                downloadEntry('116.0.5845.96', 'mac-arm64'),
              ],
            },
          },
        ],
      });
      assert.deepStrictEqual(Object.keys(parseKnownGoodVersionsWithDownloadsJson(json)), [
        '116.0.5845.96/chromedriver-mac-arm64.zip',
      ]);
    });

    it('should throw if the JSON is malformed', function () {
      assert.throws(() => parseKnownGoodVersionsWithDownloadsJson('{"versions": ['), /cannot be parsed/);
    });

    it('should throw if versions are not a list', function () {
      for (const json of ['{}', '{"versions": {}}', 'null']) {
        assert.throws(() => parseKnownGoodVersionsWithDownloadsJson(json), /not supported/);
      }
    });
  });

  describe('parseLatestKnownGoodVersionsJson', function () {
    it('should return the stable channel version', function () {
      const json = JSON.stringify({
        timestamp: '2023-07-28T13:09:17.036Z',
        channels: {
          Stable: {channel: 'Stable', version: '115.0.5790.102', revision: '1148114'},
          Beta: {channel: 'Beta', version: '116.0.5845.49', revision: '1160321'},
        },
      });
      assert.strictEqual(parseLatestKnownGoodVersionsJson(json), '115.0.5790.102');
    });

    it('should throw if the JSON is malformed', function () {
      assert.throws(() => parseLatestKnownGoodVersionsJson('{"channels":'), /cannot be parsed/);
    });

    it('should throw if there is no stable version', function () {
      for (const json of [
        '{}',
        '{"channels": {}}',
        '{"channels": {"Beta": {"version": "116.0.5845.49"}}}',
        '{"channels": {"Stable": {"channel": "Stable"}}}',
      ]) {
        assert.throws(() => parseLatestKnownGoodVersionsJson(json), /not supported/);
      }
    });
  });
});
