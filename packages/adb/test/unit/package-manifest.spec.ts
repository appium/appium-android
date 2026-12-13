import assert from 'node:assert/strict';
import {describe, it, beforeEach, mock} from 'node:test';

import * as teen_process from 'teen_process';

let currentExec: (...args: any[]) => any = async () => ({stdout: '', stderr: '', code: 0});

mock.module('teen_process', {
  namedExports: {
    ...teen_process,
    exec: (...args: any[]) => currentExec(...args),
  },
});

const {ADB} = await import('../../lib/adb.js');
const {readPackageManifest} = await import('../../lib/tools/package-manifest.js');

const BADGING = `package: name='io.appium.android.apis' versionCode='26' versionName='6.0.0' platformBuildVersionName='13' platformBuildVersionCode='33' compileSdkVersion='33' compileSdkVersionCodename='13'
sdkVersion:'26'
targetSdkVersion:'33'
uses-permission: name='android.permission.INTERNET'
uses-permission: name='android.permission.CAMERA'
application-label:'API Demos'
launchable-activity: name='io.appium.android.apis.ApiDemos'  label='' icon=''
locales: '--_--' 'af' 'en-AU' 'zh-TW'
native-code: 'arm64-v8a' 'x86'
densities: '120' '160' '65535'
`;

describe('readPackageManifest', function () {
  let adb: InstanceType<typeof ADB>;
  let execCalls: any[][];

  beforeEach(function () {
    adb = new ADB();
    adb.initAapt2 = async () => {};
    adb.binaries = {aapt2: '/sdk/aapt2'};
    execCalls = [];
    currentExec = async (...args: any[]) => {
      execCalls.push(args);
      return {stdout: BADGING, stderr: '', code: 0};
    };
  });

  it('dumps the badging of the given apk with aapt2', async function () {
    await readPackageManifest.call(adb, '/tmp/app.apk');
    assert.deepStrictEqual(execCalls[0].slice(0, 2), ['/sdk/aapt2', ['dump', 'badging', '/tmp/app.apk']]);
  });

  it('parses the package, sdk, permission, activity, locale, abi and density lines', async function () {
    assert.deepStrictEqual(await readPackageManifest.call(adb, '/tmp/app.apk'), {
      name: 'io.appium.android.apis',
      versionCode: 26,
      versionName: '6.0.0',
      platformBuildVersionName: '13',
      platformBuildVersionCode: 33,
      compileSdkVersion: 33,
      compileSdkVersionCodename: '13',
      minSdkVersion: 26,
      targetSdkVersion: 33,
      usesPermissions: ['android.permission.INTERNET', 'android.permission.CAMERA'],
      launchableActivity: {name: 'io.appium.android.apis.ApiDemos'},
      architectures: ['arm64-v8a', 'x86'],
      locales: ['--_--', 'af', 'en-AU', 'zh-TW'],
      densities: [120, 160, 65535],
    });
  });

  it('reads the minimum sdk from the minSdkVersion line of the newer aapt2 output', async function () {
    currentExec = async () => ({stdout: `package: name='a.b'\nminSdkVersion:'21'\n`, stderr: '', code: 0});
    const {minSdkVersion} = await readPackageManifest.call(adb, '/tmp/app.apk');
    assert.strictEqual(minSdkVersion, 21);
  });

  it('returns the defaults for a manifest without the optional lines', async function () {
    currentExec = async () => ({stdout: `package: name='a.b' versionCode='1'\n`, stderr: '', code: 0});
    assert.deepStrictEqual(await readPackageManifest.call(adb, '/tmp/app.apk'), {
      name: 'a.b',
      versionCode: 1,
      minSdkVersion: 0,
      compileSdkVersion: 0,
      usesPermissions: [],
      launchableActivity: {name: ''},
      architectures: [],
      locales: [],
      densities: [],
    });
  });

  it('fails if aapt2 cannot be located', async function () {
    adb.binaries = {};
    await assert.rejects(readPackageManifest.call(adb, '/tmp/app.apk'), /aapt2 binary is not available/);
  });

  it('suggests updating the build tools if aapt2 does not know the badging command', async function () {
    currentExec = async () => {
      throw Object.assign(new Error('failed'), {stderr: `ERROR: Unable to open 'badging'`});
    };
    await assert.rejects(
      readPackageManifest.call(adb, '/tmp/app.apk'),
      /Cannot read the manifest from '\/tmp\/app\.apk'\. Update build tools/,
    );
  });

  it('reports the original error if aapt2 fails for another reason', async function () {
    currentExec = async () => {
      throw Object.assign(new Error('failed'), {stderr: 'ERROR: not a zip'});
    };
    await assert.rejects(readPackageManifest.call(adb, '/tmp/app.apk'), /Original error: ERROR: not a zip/);
  });
});
