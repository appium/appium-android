import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import sinon from 'sinon';

import type {ChromedriverCommandContext} from '../../lib/commands/types.js';
import {getChromeVersionForAutodetection} from '../../lib/commands/version.js';

function makeAdb(apiLevel: number, versions: Record<string, string>) {
  return {
    getApiLevel: sinon.stub().resolves(apiLevel),
    getPackageInfo: sinon.stub().callsFake(async (pkg: string) => ({versionName: versions[pkg]})),
  };
}

function makeContext(props: Record<string, any> = {}): ChromedriverCommandContext {
  return {
    log: {debug: sinon.stub(), info: sinon.stub(), warn: sinon.stub()},
    capabilities: {},
    ...props,
  } as unknown as ChromedriverCommandContext;
}

async function detect(ctx: ChromedriverCommandContext): Promise<string | null> {
  const version = await getChromeVersionForAutodetection.call(ctx);
  return version === null ? null : version.version;
}

describe('getChromeVersionForAutodetection', function () {
  it('should ignore CDP details without a version number', async function () {
    const adb = makeAdb(33, {'com.android.chrome': '99.0.4844.88'});
    const ctx = makeContext({adb, bundleId: 'com.android.chrome', details: {info: {Browser: 'Chrome'}}});
    assert.strictEqual(await detect(ctx), '99.0.4844');
  });

  describe('WebView shell', function () {
    it('should probe the system WebView providers in order', async function () {
      const adb = makeAdb(33, {'com.android.webview': '110.0.5481.153', 'com.android.chrome': '99.0.4844.88'});
      const ctx = makeContext({adb, bundleId: 'org.chromium.webview_shell'});
      assert.strictEqual(await detect(ctx), '110.0.5481');
      assert.strictEqual(ctx.bundleId, 'com.android.webview');
      assert.deepStrictEqual(
        adb.getPackageInfo.args.map(([pkg]) => pkg),
        ['com.google.android.webview', 'com.android.webview'],
      );
      sinon.assert.notCalled(adb.getApiLevel);
    });

    it('should return null if no WebView provider reports a version', async function () {
      const adb = makeAdb(33, {'com.android.chrome': '99.0.4844.88'});
      const ctx = makeContext({adb, bundleId: 'org.chromium.webview_shell'});
      assert.strictEqual(await detect(ctx), null);
      assert.strictEqual(ctx.bundleId, 'org.chromium.webview_shell');
    });

    it('should return null without adb', async function () {
      const ctx = makeContext({bundleId: 'org.chromium.webview_shell'});
      assert.strictEqual(await detect(ctx), null);
    });
  });

  describe('legacy WebView', function () {
    it('should use the Chrome package on API 28 and below', async function () {
      const adb = makeAdb(28, {'com.google.android.webview': '70.0.3538.110', 'com.android.chrome': '71.0.3578.99'});
      const ctx = makeContext({adb, bundleId: 'com.google.android.webview'});
      assert.strictEqual(await detect(ctx), '71.0.3578');
      assert.strictEqual(ctx.bundleId, 'com.android.chrome');
    });

    it('should keep the WebView package on API 29 and above', async function () {
      const adb = makeAdb(29, {'com.google.android.webview': '76.0.3809.132', 'com.android.chrome': '77.0.3865.92'});
      const ctx = makeContext({adb, bundleId: 'com.google.android.webview'});
      assert.strictEqual(await detect(ctx), '76.0.3809');
      assert.strictEqual(ctx.bundleId, 'com.google.android.webview');
    });

    it('should keep a non-WebView package on old API levels', async function () {
      const adb = makeAdb(26, {'com.example.app': '1.2.3', 'com.android.chrome': '71.0.3578.99'});
      const ctx = makeContext({adb, bundleId: 'com.example.app'});
      assert.strictEqual(await detect(ctx), '1.2.3');
      assert.strictEqual(ctx.bundleId, 'com.example.app');
    });
  });

  describe('no bundle id', function () {
    it('should fall back to Chrome if no WebView provider reports a version', async function () {
      const adb = makeAdb(33, {'com.android.chrome': '99.0.4844.88'});
      const ctx = makeContext({adb});
      assert.strictEqual(await detect(ctx), '99.0.4844');
      assert.strictEqual(ctx.bundleId, 'com.android.chrome');
      assert.deepStrictEqual(
        adb.getPackageInfo.args.map(([pkg]) => pkg),
        ['com.google.android.webview', 'com.android.webview', 'com.android.chrome'],
      );
    });

    it('should default the bundle id to Chrome without adb', async function () {
      const ctx = makeContext();
      assert.strictEqual(await detect(ctx), null);
      assert.strictEqual(ctx.bundleId, 'com.android.chrome');
    });
  });
});
