import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {describe, it, before, after, beforeEach} from 'node:test';

import {fs, system, tempDir, zip} from '@appium/support';

import type {ChromedriverStorageClient as StorageClient} from '../../lib/storage-client/storage-client.js';
import type {SyncOptions} from '../../lib/types.js';

const LEGACY_VERSIONS = ['2.46', '73.0.3683.68', '90.0.4430.24'];
const LEGACY_PLATFORMS = ['linux64', 'mac64', 'win32'];
const LEGACY_KEYS = LEGACY_VERSIONS.flatMap((version) => [
  ...LEGACY_PLATFORMS.map((platform) => `${version}/chromedriver_${platform}.zip`),
  `${version}/notes.txt`,
]);
const toLegacyIndex = (keys: string[], etag = 'etag') =>
  '<ListBucketResult>' +
  keys.map((key) => `<Contents><Key>${key}</Key><ETag>"${etag}"</ETag></Contents>`).join('') +
  '</ListBucketResult>';
const CHROMELABS_INDEX = JSON.stringify({
  versions: ['115.0.5790.102', '158.0.8127.107'].map((version) => ({
    version,
    downloads: {
      chromedriver: [{platform: 'linux64', url: `https://example.com/${version}/linux64/chromedriver-linux64.zip`}],
    },
  })),
});
const PROXY_PAGE = '<html><body><p>Blocked by policy</p></body></html>';
const MODERN_KEY = '158.0.8127.107/chromedriver-linux64.zip';

describe('ChromedriverStorageClient mapping retrieval', function () {
  let server: http.Server;
  let baseUrl: string;
  let ChromedriverStorageClient: typeof StorageClient;
  /** Response bodies by URL path. A missing one makes the server respond with 503, a null one makes it hang */
  let responses: Record<string, string | Buffer | null>;
  let requestedNotes: string[];

  before(async function () {
    server = http.createServer((req, res) => {
      const url = String(req.url);
      if (url.endsWith('/notes.txt')) {
        requestedNotes.push(url);
      }
      if (responses[url] === null) {
        return;
      }
      res.writeHead(url in responses ? 200 : 503);
      res.end(responses[url]);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // The storage URLs are read when the module is loaded
    process.env.npm_config_chromedriver_cdnurl = `${baseUrl}/legacy`;
    process.env.npm_config_chromelabs_url = baseUrl;
    ({ChromedriverStorageClient} = await import('../../lib/storage-client/storage-client.js'));
  });

  after(async function () {
    delete process.env.npm_config_chromedriver_cdnurl;
    delete process.env.npm_config_chromelabs_url;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(function () {
    requestedNotes = [];
    responses = {
      '/legacy': toLegacyIndex(LEGACY_KEYS),
      '/chrome-for-testing/known-good-versions-with-downloads.json': CHROMELABS_INDEX,
    };
    responses['/legacy/2.46/notes.txt'] =
      '----------ChromeDriver v2.46 (2019-02-01)----------\nSupports Chrome v71-73\n';
    responses['/legacy/73.0.3683.68/notes.txt'] =
      '----------ChromeDriver 73.0.3683.68 (2019-03-06)----------\nSupports Chrome version 73\n';
    responses['/legacy/90.0.4430.24/notes.txt'] =
      '----------ChromeDriver 90.0.4430.24 (2021-04-15)----------\nSupports Chrome version 90\n';
  });

  it('should request release notes once per driver version up to v73', async function () {
    const mapping = await new ChromedriverStorageClient().retrieveMapping();
    assert.deepStrictEqual(requestedNotes.sort(), ['/legacy/2.46/notes.txt', '/legacy/73.0.3683.68/notes.txt']);
    for (const platform of LEGACY_PLATFORMS) {
      assert.strictEqual(mapping[`2.46/chromedriver_${platform}.zip`].minBrowserVersion, '71');
      assert.strictEqual(mapping[`73.0.3683.68/chromedriver_${platform}.zip`].minBrowserVersion, '73');
    }
    assert.strictEqual(mapping[MODERN_KEY].minBrowserVersion, '158');
  });

  it('should not need release notes for newer drivers', async function () {
    const mapping = await new ChromedriverStorageClient().retrieveMapping(false);
    assert.deepStrictEqual(requestedNotes, []);
    assert.strictEqual(mapping['73.0.3683.68/chromedriver_linux64.zip'].minBrowserVersion, null);
    assert.strictEqual(mapping['90.0.4430.24/chromedriver_linux64.zip'].minBrowserVersion, '90');
    assert.strictEqual(mapping[MODERN_KEY].minBrowserVersion, '158');
  });

  it('should keep other drivers if some release notes cannot be retrieved', async function () {
    delete responses['/legacy/2.46/notes.txt'];
    const mapping = await new ChromedriverStorageClient().retrieveMapping();
    assert.strictEqual(mapping['2.46/chromedriver_linux64.zip'].minBrowserVersion, null);
    assert.strictEqual(mapping['73.0.3683.68/chromedriver_linux64.zip'].minBrowserVersion, '73');
    assert.strictEqual(mapping[MODERN_KEY].minBrowserVersion, '158');
  });

  it('should give up on release notes after several timeouts', async function () {
    const versions = Array.from({length: 20}, (_, i) => `2.${i + 20}`);
    responses['/legacy'] = toLegacyIndex(versions.flatMap((v) => [`${v}/chromedriver_linux64.zip`, `${v}/notes.txt`]));
    for (const version of versions) {
      responses[`/legacy/${version}/notes.txt`] = null;
    }
    const mapping = await new ChromedriverStorageClient({timeout: 300}).retrieveMapping();
    assert.ok(requestedNotes.length < 10, `Requested ${requestedNotes.length} files`);
    assert.strictEqual(mapping[MODERN_KEY].minBrowserVersion, '158');
  });

  it('should only load release notes in syncDrivers for browsers that need them', async function () {
    const client = new ChromedriverStorageClient();
    // There are no drivers for this OS, so nothing is downloaded
    const osInfo = {name: 'unknown', arch: '64', cpu: 'intel'};
    await client.syncDrivers({minBrowserVersion: 120, osInfo});
    assert.deepStrictEqual(requestedNotes, []);
    await client.syncDrivers({minBrowserVersion: 72, osInfo});
    assert.strictEqual(requestedNotes.length, 2);
    await client.syncDrivers({minBrowserVersion: 72, osInfo});
    assert.strictEqual(requestedNotes.length, 2);
  });

  describe('syncDrivers with legacy and Chrome for Testing downloads', function () {
    const osInfo = {name: 'win', arch: '64', cpu: 'intel'};
    const legacy = '114.0.5735.90';
    const modern = '115.0.5790.102';
    const legacyKey = `${legacy}/chromedriver_win32.zip`;
    const modernKey = `${modern}/chromedriver-win64.zip`;
    let archive: Buffer;

    let cleanupStore: (() => Promise<void>) | undefined;

    before(async function () {
      const root = await tempDir.openDir();
      try {
        await fs.writeFile(path.join(root, 'chromedriver.exe'), 'test driver');
        archive = await zip.toInMemoryZip(root);
      } finally {
        await fs.rimraf(root);
      }
      const {TRUST_STORE_SUFFIX_ENV, getTrustStoreDir} = await import('../../lib/checksums.js');
      const previous = process.env[TRUST_STORE_SUFFIX_ENV];
      process.env[TRUST_STORE_SUFFIX_ENV] = `sync-test-${path.basename(root)}`;
      const store = getTrustStoreDir();
      cleanupStore = async () => {
        if (previous === undefined) {
          delete process.env[TRUST_STORE_SUFFIX_ENV];
        } else {
          process.env[TRUST_STORE_SUFFIX_ENV] = previous;
        }
        await fs.rimraf(store);
      };
    });

    after(async () => await cleanupStore?.());

    beforeEach(function () {
      const etag = createHash('md5').update(archive).digest('hex');
      responses['/legacy'] = toLegacyIndex(
        [
          ...LEGACY_KEYS,
          legacyKey,
          '2.6/chromedriver_win32.zip',
          '2.6/chromedriver_win32_debug.zip',
          '2.6/chromedriver_win32_debug_symbols.zip',
        ],
        etag,
      );
      for (const version of [...LEGACY_VERSIONS, legacy, '2.6']) {
        responses[`/legacy/${version}/chromedriver_win32.zip`] = archive;
      }
      const versions = [modern, '116.0.5791.0'].map((version) => {
        const chromedriver = ['win32', 'win64'].map((platform) => {
          const url = `/${version}/${platform}/chromedriver-${platform}.zip`;
          responses[url] = archive;
          return {platform, url: baseUrl + url};
        });
        return {version, downloads: {chromedriver}};
      });
      responses['/chrome-for-testing/known-good-versions-with-downloads.json'] = JSON.stringify({versions});
    });

    const cases: [string, SyncOptions, string[]][] = [
      ['legacy versions', {versions: ['2.46', legacy]}, ['2.46/chromedriver_win32.zip', legacyKey]],
      ['modern versions', {versions: [modern, '116.0.5791.0']}, [modernKey, '116.0.5791.0/chromedriver-win64.zip']],
      ['a mix of win32-only and native versions', {versions: [legacy, modern]}, [legacyKey, modernKey]],
      [
        'a release with debug and symbols archives',
        {versions: ['2.6', modern]},
        ['2.6/chromedriver_win32.zip', modernKey],
      ],
      ['an unfiltered sync', {}, [modernKey, '116.0.5791.0/chromedriver-win64.zip']],
      ['an exact browser match', {minBrowserVersion: 114}, [legacyKey]],
      ['the closest older browser match', {minBrowserVersion: 72}, ['2.46/chromedriver_win32.zip']],
    ];
    for (const [description, options, expected] of cases) {
      it(`should install the expected archives for ${description}`, async function (t) {
        const chromedriverDir = await tempDir.openDir();
        t.after(() => fs.rimraf(chromedriverDir));
        const client = new ChromedriverStorageClient({chromedriverDir});
        const keys = await client.syncDrivers({...options, osInfo});
        assert.deepStrictEqual(keys.sort(), [...expected].sort());
        const files = expected.map((key) => {
          const [version, file] = key.split('/');
          return `${path.parse(file).name}_v${version}${system.isWindows() ? '.exe' : ''}`;
        });
        assert.deepStrictEqual((await fs.readdir(chromedriverDir)).sort(), files.sort());
      });
    }
  });

  it('should use Chrome for Testing if the legacy index cannot be parsed', async function () {
    responses['/legacy'] = PROXY_PAGE;
    const mapping = await new ChromedriverStorageClient().retrieveMapping();
    assert.deepStrictEqual(Object.keys(mapping), ['115.0.5790.102/chromedriver-linux64.zip', MODERN_KEY]);
  });

  it('should use the legacy index if the Chrome for Testing one cannot be parsed', async function () {
    responses['/chrome-for-testing/known-good-versions-with-downloads.json'] = PROXY_PAGE;
    const mapping = await new ChromedriverStorageClient().retrieveMapping();
    assert.strictEqual(Object.keys(mapping).length, 9);
    assert.strictEqual(mapping['73.0.3683.68/chromedriver_linux64.zip'].minBrowserVersion, '73');
  });

  it('should throw if no index can be used', async function () {
    responses['/legacy'] = PROXY_PAGE;
    delete responses['/chrome-for-testing/known-good-versions-with-downloads.json'];
    await assert.rejects(
      () => new ChromedriverStorageClient().retrieveMapping(),
      /Cannot retrieve the information about available Chromedrivers/,
    );
  });
});
