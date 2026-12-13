import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, before} from 'node:test';

import {fs, tempDir} from '@appium/support';

import {ADB} from '../../lib/adb.js';
import {getAndroidPlatformAndPath} from '../../lib/tools/android-manifest.js';
import {readPackageManifest} from '../../lib/tools/package-manifest.js';
import {requireSdkRoot} from '../../lib/utils/index.js';
import {APIDEMOS_PKG, APIDEMOS_ACTIVITY_SHORT, getApiDemosPath} from './setup.js';

describe('Android-manifest', function () {
  let adb: ADB;
  let apiDemosPath: string;

  before(async function () {
    adb = await ADB.createADB();
    apiDemosPath = await getApiDemosPath();
  });
  it('should parse the package, launch activity and internet permission from the manifest', async function () {
    const {apkPackage, apkActivity} = await adb.packageAndLaunchActivityFromManifest(apiDemosPath);
    assert.strictEqual(apkPackage, APIDEMOS_PKG);
    assert.strictEqual(apkActivity?.endsWith(APIDEMOS_ACTIVITY_SHORT), true);
    assert.strictEqual(await adb.hasInternetPermissionFromManifest(apiDemosPath), true);
  });

  it('should compile and insert manifest', async function () {
    const tmpDir = await tempDir.openDir();
    try {
      const appPackage = APIDEMOS_PKG;
      const newPackage = `${appPackage}.test`;
      const dstDir = path.resolve(tmpDir, appPackage);
      const dstManifest = path.resolve(dstDir, 'AndroidManifest.xml');
      const newServerPath = path.resolve(tmpDir, `test.${appPackage}.apk`);

      // Create a temporary copy of the source APK to avoid modifying the original fixture
      const srcApkCopy = path.resolve(tmpDir, path.basename(apiDemosPath));
      await fs.copyFile(apiDemosPath, srcApkCopy);

      // Create a simple AndroidManifest.xml template
      const manifestContent = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    android:versionCode="1"
    android:versionName="1.0"
    package="${newPackage}">
    <uses-sdk android:minSdkVersion="17" />
    <uses-permission android:name="android.permission.INTERNET" />
    <application android:label="TestApp">
        <activity android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>`;

      await fs.mkdir(dstDir);
      await fs.writeFile(dstManifest, manifestContent, 'utf8');

      // Compile the manifest
      await adb.compileManifest(dstManifest, newPackage, appPackage);
      assert.strictEqual(await fs.exists(dstManifest), true);
      assert.strictEqual(await fs.exists(`${dstManifest}.apk`), true);

      // Insert the compiled manifest into the temporary copy of the source APK
      await adb.insertManifest(dstManifest, srcApkCopy, newServerPath);
      assert.strictEqual(await fs.exists(newServerPath), true);

      // Verify the new APK has the updated manifest
      const {name: packageName} = await readPackageManifest.bind(adb)(newServerPath);
      assert.strictEqual(packageName, newPackage);
    } finally {
      await fs.rimraf(tmpDir);
    }
  });

  it('getAndroidPlatformAndPath should return platform and path for android', async function () {
    const sdkRoot = await requireSdkRoot();
    const {platform, platformPath} = await getAndroidPlatformAndPath(sdkRoot);
    assert.ok(platform != null);
    assert.ok(platformPath != null);
  });

  it('should read package manifest', async function () {
    const manifest = await readPackageManifest.bind(adb)(apiDemosPath);
    assert.strictEqual(manifest.name, APIDEMOS_PKG);
    assert.strictEqual(manifest.versionCode, 26);
    assert.strictEqual(manifest.targetSdkVersion, 33);
    assert.strictEqual(manifest.launchableActivity.name, `${APIDEMOS_PKG}${APIDEMOS_ACTIVITY_SHORT}`);
    assert.ok(manifest.usesPermissions.includes('android.permission.INTERNET'));
    assert.ok(manifest.locales.length > 0);
    assert.ok(manifest.densities.length > 0);
  });
});
