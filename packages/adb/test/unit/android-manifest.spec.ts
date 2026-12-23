import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, beforeEach, afterEach, mock} from 'node:test';

import * as appiumSupport from '@appium/support';
import {fs, tempDir, util, zip} from '@appium/support';
import sinon from 'sinon';
import * as teen_process from 'teen_process';

let currentExec: (...args: any[]) => any = async () => ({stdout: '', stderr: '', code: 0});
let currentToArchive: typeof zip.toArchive = zip.toArchive;
let openedTempDirs: string[] = [];

mock.module('teen_process', {
  namedExports: {
    ...teen_process,
    exec: (...args: any[]) => currentExec(...args),
  },
});

// `default` is not a valid named export
const {default: _default, ...supportExports} = appiumSupport as Record<string, any>;
mock.module('@appium/support', {
  namedExports: {
    ...supportExports,
    tempDir: {
      ...tempDir,
      openDir: async () => {
        const dir = await tempDir.openDir();
        openedTempDirs.push(dir);
        return dir;
      },
    },
    zip: {...zip, toArchive: (...args: Parameters<typeof zip.toArchive>) => currentToArchive(...args)},
  },
});

const {ADB} = await import('../../lib/adb.js');
const {log} = await import('../../lib/logger.js');
const {getAndroidPlatformAndPath} = await import('../../lib/tools/android-manifest.js');

const BUILD_TOOLS = '/android-sdk/build-tools/35.0.0';
const AAPT = `${BUILD_TOOLS}/aapt`;
const AAPT2 = `${BUILD_TOOLS}/aapt2`;
const APP_PACKAGE = 'io.appium.android.apis';
const TEST_PACKAGE = `${APP_PACKAGE}.test`;
const APK = '/tmp/ApiDemos-debug.apk';
const APKS = '/tmp/ApiDemos.apks';
const BASE_SPLIT = '/tmp/apks-cache/splits/base-master.apk';

const BADGING = `package: name='io.appium.android.apis' versionCode='26' versionName='6.0.0' platformBuildVersionName='13' platformBuildVersionCode='33' compileSdkVersion='33' compileSdkVersionCodename='13'
sdkVersion:'26'
targetSdkVersion:'33'
uses-permission: name='android.permission.CAMERA'
uses-permission: name='android.permission.INTERNET'
application-label:'API Demos'
launchable-activity: name='io.appium.android.apis.ApiDemos'  label='' icon=''
`;
const BADGING_WITHOUT_TARGET_SDK = BADGING.replace(`targetSdkVersion:'33'\n`, '');
const BADGING_WITHOUT_INTERNET = BADGING.replace(
  `uses-permission: name='android.permission.INTERNET'`,
  `uses-permission: name='com.example.permission.INTERNET'`,
);

/** Builds an error shaped like the one teen_process rejects with on a non-zero exit code */
function execError(cmd: string, args: string[], stderr: string): Error {
  return Object.assign(new Error(`Command '${util.quote([cmd, ...args])}' exited with code 1`), {
    stdout: '',
    stderr,
    code: 1,
  });
}

/** Builds an error shaped like the one getSdkBinaryPath throws if a build tool is missing */
function missingBinaryError(name: string): Error {
  return new Error(
    `Could not find '${name}' in ["${BUILD_TOOLS}/${name}"]. ` +
      `Do you have Android Build Tools installed at '/android-sdk'?`,
  );
}

describe('android manifest', function () {
  let sandbox: sinon.SinonSandbox;
  let mocks: {fs: any};
  let adb: InstanceType<typeof ADB>;
  let execCalls: any[][];
  let badging: string;
  let initAapt: sinon.SinonSpy;
  let initAapt2: sinon.SinonSpy;
  let tmpRoot: string | undefined;
  let manifest: string;
  let compiledManifest: string;

  /** Writes a manifest template to a temporary folder, like the drivers do before compiling it */
  async function createManifest(): Promise<string> {
    const root = await tempDir.openDir();
    tmpRoot = root;
    manifest = path.join(root, 'work', 'AndroidManifest.xml');
    compiledManifest = `${manifest}.apk`;
    await fs.mkdir(path.dirname(manifest), {recursive: true});
    await fs.writeFile(manifest, `<manifest package="${TEST_PACKAGE}"/>`, 'utf8');
    currentExec = async (...args: any[]) => {
      execCalls.push(args);
      return {stdout: '', stderr: '', code: 0};
    };
    return root;
  }

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    mocks = {
      fs: sandbox.mock(fs),
    };
    adb = new ADB();
    adb.binaries = {};
    initAapt = sandbox.spy(async () => {
      adb.binaries!.aapt = AAPT;
    });
    initAapt2 = sandbox.spy(async () => {
      adb.binaries!.aapt2 = AAPT2;
    });
    adb.initAapt = initAapt;
    adb.initAapt2 = initAapt2;
    badging = BADGING;
    execCalls = [];
    currentExec = async (...args: any[]) => {
      execCalls.push(args);
      return {stdout: badging, stderr: '', code: 0};
    };
  });

  afterEach(async function () {
    try {
      sandbox.verifyAndRestore();
    } finally {
      if (tmpRoot) {
        await fs.rimraf(tmpRoot);
        tmpRoot = undefined;
      }
    }
  });

  describe('getAndroidPlatformAndPath', function () {
    let warn: sinon.SinonStub;

    beforeEach(function () {
      warn = sandbox.stub(log, 'warn');
    });

    it('should get the latest available API', async function () {
      const ANDROID_HOME = '/path/to/android/home';

      mocks.fs
        .expects('glob')
        .returns([
          path.resolve(ANDROID_HOME, 'platforms', 'android-17', 'build.prop'),
          path.resolve(ANDROID_HOME, 'platforms', 'android-25', 'build.prop'),
          path.resolve(ANDROID_HOME, 'platforms', 'android-22', 'build.prop'),
        ]);
      mocks.fs
        .expects('readFile')
        .exactly(3)
        .onCall(0)
        .returns(
          `
          ro.build.version.incremental=1425461
          ro.build.version.sdk=17
          ro.build.version.codename=REL
          ro.build.version.release=4.2.2`,
        )
        .onCall(1)
        .returns(
          `
          ro.build.version.incremental=1425461
          ro.build.version.sdk=25
          ro.build.version.codename=REL
          ro.build.version.release=7.0`,
        )
        .onCall(2).returns(`
          ro.build.version.incremental=1425461
          ro.build.version.sdk=22
          ro.build.version.codename=REL
          ro.build.version.release=5.1`);
      const platformAndPath = await getAndroidPlatformAndPath(ANDROID_HOME);
      assert.strictEqual(platformAndPath.platform, 'android-25');
      assert.strictEqual(platformAndPath.platformPath, path.resolve(ANDROID_HOME, 'platforms', 'android-25'));
    });

    it('should compare API levels numerically', async function () {
      const ANDROID_HOME = '/path/to/android/home';

      mocks.fs
        .expects('glob')
        .returns([
          path.resolve(ANDROID_HOME, 'platforms', 'android-9', 'build.prop'),
          path.resolve(ANDROID_HOME, 'platforms', 'android-36', 'build.prop'),
        ]);
      mocks.fs
        .expects('readFile')
        .exactly(2)
        .onCall(0)
        .returns('ro.build.version.sdk=9')
        .onCall(1)
        .returns('ro.build.version.sdk=36');
      const platformAndPath = await getAndroidPlatformAndPath(ANDROID_HOME);
      assert.strictEqual(platformAndPath.platform, 'android-36');
    });

    it('should skip a platform whose build.prop has no SDK version', async function () {
      const ANDROID_HOME = '/path/to/android/home';

      mocks.fs
        .expects('glob')
        .returns([
          path.resolve(ANDROID_HOME, 'platforms', 'android-34', 'build.prop'),
          path.resolve(ANDROID_HOME, 'platforms', 'android-35', 'build.prop'),
        ]);
      mocks.fs
        .expects('readFile')
        .exactly(2)
        .onCall(0)
        .returns('ro.build.version.min_supported_target_sdk=28\nro.build.version.release=14')
        .onCall(1)
        .returns('ro.build.version.min_supported_target_sdk=28\nro.build.version.sdk=35');
      assert.deepStrictEqual(await getAndroidPlatformAndPath(ANDROID_HOME), {
        platform: 'android-35',
        platformPath: path.resolve(ANDROID_HOME, 'platforms', 'android-35'),
      });
      sinon.assert.calledOnceWithExactly(warn, sinon.match('android-34'));
    });

    it('should return null platform and path if no platform is installed', async function () {
      mocks.fs.expects('glob').returns([]);
      assert.deepStrictEqual(await getAndroidPlatformAndPath('/path/to/android/home'), {
        platform: null,
        platformPath: null,
      });
      sinon.assert.calledOnceWithExactly(warn, sinon.match(path.resolve('/path/to/android/home', 'platforms')));
    });
  });

  describe('packageAndLaunchActivityFromManifest', function () {
    it('should read the package and the launchable activity of an .apk', async function () {
      const extractBaseApk = sandbox.stub(adb, 'extractBaseApk');
      assert.deepStrictEqual(await adb.packageAndLaunchActivityFromManifest(APK), {
        apkPackage: 'io.appium.android.apis',
        apkActivity: 'io.appium.android.apis.ApiDemos',
      });
      sinon.assert.notCalled(extractBaseApk);
      assert.deepStrictEqual(execCalls[0].slice(0, 2), [AAPT2, ['dump', 'badging', APK]]);
    });

    it('should read the manifest of the base split of an .apks bundle', async function () {
      const extractBaseApk = sandbox.stub(adb, 'extractBaseApk').resolves(BASE_SPLIT);
      assert.deepStrictEqual(await adb.packageAndLaunchActivityFromManifest(APKS), {
        apkPackage: 'io.appium.android.apis',
        apkActivity: 'io.appium.android.apis.ApiDemos',
      });
      sinon.assert.calledOnceWithExactly(extractBaseApk, APKS);
      assert.deepStrictEqual(execCalls[0].slice(0, 2), [AAPT2, ['dump', 'badging', BASE_SPLIT]]);
    });
  });

  describe('targetSdkVersionFromManifest', function () {
    it('should read the target SDK version of an .apk', async function () {
      const extractBaseApk = sandbox.stub(adb, 'extractBaseApk');
      assert.strictEqual(await adb.targetSdkVersionFromManifest(APK), 33);
      sinon.assert.notCalled(extractBaseApk);
      assert.deepStrictEqual(execCalls[0].slice(0, 2), [AAPT2, ['dump', 'badging', APK]]);
    });

    it('should read the target SDK version of the base split of an .apks bundle', async function () {
      const extractBaseApk = sandbox.stub(adb, 'extractBaseApk').resolves(BASE_SPLIT);
      assert.strictEqual(await adb.targetSdkVersionFromManifest(APKS), 33);
      sinon.assert.calledOnceWithExactly(extractBaseApk, APKS);
      assert.deepStrictEqual(execCalls[0].slice(0, 2), [AAPT2, ['dump', 'badging', BASE_SPLIT]]);
    });

    it('should name the given .apks bundle if the manifest has no target SDK version', async function () {
      badging = BADGING_WITHOUT_TARGET_SDK;
      sandbox.stub(adb, 'extractBaseApk').resolves(BASE_SPLIT);
      await assert.rejects(adb.targetSdkVersionFromManifest(APKS), (err: Error) => {
        assert.ok(err.message.includes(`'${APKS}'`));
        assert.ok(err.message.includes('targetSdkVersion'));
        return true;
      });
    });
  });

  describe('targetSdkVersionUsingPKG', function () {
    const DUMPSYS_PACKAGE = `Packages:
  Package [io.appium.android.apis] (2036fd1):
    userId=10225
    codePath=/data/app/~~5Wq0bQ==/io.appium.android.apis-Nf2xQ==
    versionCode=26 minSdk=26 targetSdk=33
    versionName=6.0.0
    splits=[base]
    apkSigningVersion=2
`;

    it('should read the target SDK version from the dumpsys output of the device', async function () {
      const shell = sandbox.stub(adb, 'shell').resolves(DUMPSYS_PACKAGE);
      assert.strictEqual(await adb.targetSdkVersionUsingPKG(APP_PACKAGE), 33);
      sinon.assert.calledOnceWithExactly(shell, ['dumpsys', 'package', APP_PACKAGE], {quoteArgs: true});
    });

    it('should parse the given dumpsys output without calling the device', async function () {
      const shell = sandbox.stub(adb, 'shell');
      assert.strictEqual(await adb.targetSdkVersionUsingPKG(APP_PACKAGE, DUMPSYS_PACKAGE), 33);
      sinon.assert.notCalled(shell);
    });

    it('should call the device if the given output is empty', async function () {
      sandbox.stub(adb, 'shell').resolves('    versionCode=26 minSdk=26 targetSdk=33\n');
      assert.strictEqual(await adb.targetSdkVersionUsingPKG(APP_PACKAGE, ''), 33);
    });

    it('should use the first targetSdk match of the dumpsys output', async function () {
      const output = [
        'Packages:',
        '    versionCode=27 minSdk=26 targetSdk=35',
        'Hidden system packages:',
        '    versionCode=26 minSdk=26 targetSdk=33',
      ].join('\n');
      assert.strictEqual(await adb.targetSdkVersionUsingPKG(APP_PACKAGE, output), 35);
    });

    it('should return 0 if the dumpsys output has no target SDK version', async function () {
      sandbox.stub(adb, 'shell').resolves(`Unable to find package: ${APP_PACKAGE}\n`);
      assert.strictEqual(await adb.targetSdkVersionUsingPKG(APP_PACKAGE), 0);
    });
  });

  describe('hasInternetPermissionFromManifest', function () {
    it('should be true if the .apk requests the INTERNET permission', async function () {
      const extractBaseApk = sandbox.stub(adb, 'extractBaseApk');
      assert.strictEqual(await adb.hasInternetPermissionFromManifest(APK), true);
      sinon.assert.notCalled(extractBaseApk);
      assert.deepStrictEqual(execCalls[0].slice(0, 2), [AAPT2, ['dump', 'badging', APK]]);
    });

    it('should be false if the .apk requests other permissions only', async function () {
      badging = BADGING_WITHOUT_INTERNET;
      assert.strictEqual(await adb.hasInternetPermissionFromManifest(APK), false);
    });

    it('should check the base split of an .apks bundle', async function () {
      const extractBaseApk = sandbox.stub(adb, 'extractBaseApk').resolves(BASE_SPLIT);
      assert.strictEqual(await adb.hasInternetPermissionFromManifest(APKS), true);
      sinon.assert.calledOnceWithExactly(extractBaseApk, APKS);
      assert.deepStrictEqual(execCalls[0].slice(0, 2), [AAPT2, ['dump', 'badging', BASE_SPLIT]]);
    });
  });

  describe('compileManifest', function () {
    let androidJar: string;

    beforeEach(async function () {
      const root = await createManifest();
      adb.sdkRoot = path.join(root, 'android-sdk');
      for (const sdk of [34, 35]) {
        const platformPath = path.join(adb.sdkRoot, 'platforms', `android-${sdk}`);
        await fs.mkdir(platformPath, {recursive: true});
        await fs.writeFile(
          path.join(platformPath, 'build.prop'),
          `ro.build.version.sdk=${sdk}\nro.build.version.codename=REL\n`,
          'utf8',
        );
      }
      androidJar = path.resolve(adb.sdkRoot, 'platforms', 'android-35', 'android.jar');
    });

    it('should link the manifest with aapt2 against android.jar of the newest platform', async function () {
      await adb.compileManifest(manifest, TEST_PACKAGE, APP_PACKAGE);
      assert.deepStrictEqual(execCalls, [
        [
          AAPT2,
          [
            'link',
            '-o',
            compiledManifest,
            '--manifest',
            manifest,
            '--rename-manifest-package',
            TEST_PACKAGE,
            '--rename-instrumentation-target-package',
            APP_PACKAGE,
            '-I',
            androidJar,
            '-v',
          ],
        ],
      ]);
      sinon.assert.notCalled(initAapt);
    });

    it('should remove a stale compiled manifest before linking', async function () {
      await fs.writeFile(compiledManifest, 'stale', 'utf8');
      let existedOnLink: boolean | undefined;
      currentExec = async (...args: any[]) => {
        execCalls.push(args);
        existedOnLink = await fs.exists(compiledManifest);
        return {stdout: '', stderr: '', code: 0};
      };
      await adb.compileManifest(manifest, TEST_PACKAGE, APP_PACKAGE);
      assert.strictEqual(execCalls.length, 1);
      assert.strictEqual(existedOnLink, false);
    });

    it('should package the manifest with aapt if aapt2 link fails', async function () {
      currentExec = async (...args: any[]) => {
        execCalls.push(args);
        if (args[0] === AAPT2) {
          throw execError(args[0], args[1], `error: failed to load include path ${androidJar}.`);
        }
        return {stdout: '', stderr: '', code: 0};
      };
      await adb.compileManifest(manifest, TEST_PACKAGE, APP_PACKAGE);
      assert.strictEqual(execCalls.length, 2);
      assert.strictEqual(execCalls[0][0], AAPT2);
      assert.deepStrictEqual(execCalls[1], [
        AAPT,
        [
          'package',
          '-M',
          manifest,
          '--rename-manifest-package',
          TEST_PACKAGE,
          '--rename-instrumentation-target-package',
          APP_PACKAGE,
          '-I',
          androidJar,
          '-F',
          compiledManifest,
          '-f',
        ],
      ]);
    });

    it('should package the manifest with aapt if aapt2 cannot be found', async function () {
      adb.initAapt2 = async () => {
        throw missingBinaryError('aapt2');
      };
      await adb.compileManifest(manifest, TEST_PACKAGE, APP_PACKAGE);
      assert.deepStrictEqual(
        execCalls.map(([cmd, args]) => [cmd, args[0]]),
        [[AAPT, 'package']],
      );
    });

    it('should rethrow the aapt lookup error if neither aapt2 nor aapt can be found', async function () {
      const aaptError = missingBinaryError('aapt');
      adb.initAapt2 = async () => {
        throw missingBinaryError('aapt2');
      };
      adb.initAapt = async () => {
        throw aaptError;
      };
      await assert.rejects(adb.compileManifest(manifest, TEST_PACKAGE, APP_PACKAGE), (err: Error) => err === aaptError);
      assert.deepStrictEqual(execCalls, []);
    });

    it('should fail with the aapt error as the cause if aapt fails too', async function () {
      let aaptError: Error | undefined;
      currentExec = async (...args: any[]) => {
        execCalls.push(args);
        if (args[0] === AAPT2) {
          throw execError(args[0], args[1], `error: failed to load include path ${androidJar}.`);
        }
        aaptError = execError(args[0], args[1], `ERROR: Asset package include '${androidJar}' not found.`);
        throw aaptError;
      };
      await assert.rejects(adb.compileManifest(manifest, TEST_PACKAGE, APP_PACKAGE), (err: Error) => {
        assert.ok(aaptError);
        assert.strictEqual(err.cause, aaptError);
        assert.ok(err.message.includes(aaptError.message));
        return true;
      });
      assert.deepStrictEqual(
        execCalls.map(([cmd]) => cmd),
        [AAPT2, AAPT],
      );
    });

    it('should fail without running aapt2 if no platform is installed', async function () {
      adb.sdkRoot = path.join(tmpRoot as string, 'empty-sdk');
      await fs.mkdir(path.join(adb.sdkRoot, 'platforms'), {recursive: true});
      // A plain Error, not the TypeError path.resolve would throw for a missing platform path
      await assert.rejects(
        adb.compileManifest(manifest, TEST_PACKAGE, APP_PACKAGE),
        (err: Error) => err.constructor === Error && err.message.includes('platform'),
      );
      sinon.assert.notCalled(initAapt2);
      assert.deepStrictEqual(execCalls, []);
    });
  });

  describe('insertManifest', function () {
    let srcApk: string;
    let dstApk: string;

    async function createZip(dstPath: string, entries: Record<string, string>): Promise<void> {
      const dir = path.join(tmpRoot as string, `src-${path.basename(dstPath)}`);
      await fs.mkdir(dir, {recursive: true});
      for (const [name, content] of Object.entries(entries)) {
        await fs.writeFile(path.join(dir, name), content, 'utf8');
      }
      await fs.mkdir(path.dirname(dstPath), {recursive: true});
      await zip.toArchive(dstPath, {cwd: dir});
    }

    async function readZipEntries(zipPath: string): Promise<Record<string, string>> {
      const dir = path.join(tmpRoot as string, `extracted-${path.basename(zipPath)}`);
      await zip.extractAllTo(zipPath, dir);
      const result: Record<string, string> = {};
      for (const name of await fs.readdir(dir)) {
        result[name] = await fs.readFile(path.join(dir, name), 'utf8');
      }
      return result;
    }

    function failAaptCommand(command: 'remove' | 'add') {
      currentExec = async (...args: any[]) => {
        execCalls.push(args);
        if (args[1][0] === command) {
          throw execError(args[0], args[1], `ERROR: unable to open '${dstApk}' as Zip file for writing`);
        }
        return {stdout: '', stderr: '', code: 0};
      };
    }

    beforeEach(async function () {
      const root = await createManifest();
      srcApk = path.join(root, 'apps', 'ApiDemos-debug.apk');
      dstApk = path.join(root, 'out', `test.${APP_PACKAGE}.apk`);
      await fs.mkdir(path.dirname(dstApk), {recursive: true});
      await createZip(srcApk, {'AndroidManifest.xml': 'original manifest', 'classes.dex': 'dex'});
      await createZip(compiledManifest, {'AndroidManifest.xml': 'compiled manifest', 'resources.arsc': 'res'});
      openedTempDirs = [];
      currentToArchive = zip.toArchive;
    });

    it('should add the compiled manifest to a copy of the source apk with aapt', async function () {
      let manifestOnAdd: string | undefined;
      currentExec = async (...args: any[]) => {
        execCalls.push(args);
        if (args[1][0] === 'add') {
          manifestOnAdd = await fs.readFile(manifest, 'utf8');
        }
        return {stdout: '', stderr: '', code: 0};
      };
      await adb.insertManifest(manifest, srcApk, dstApk);
      assert.deepStrictEqual(execCalls, [
        [AAPT, ['remove', dstApk, 'AndroidManifest.xml']],
        [AAPT, ['add', dstApk, 'AndroidManifest.xml'], {cwd: path.dirname(manifest)}],
      ]);
      assert.strictEqual(manifestOnAdd, 'compiled manifest');
      assert.deepStrictEqual(await fs.readFile(dstApk), await fs.readFile(srcApk));
      assert.deepStrictEqual(openedTempDirs, []);
    });

    it('should still add the manifest with aapt if aapt cannot remove the old one', async function () {
      failAaptCommand('remove');
      await adb.insertManifest(manifest, srcApk, dstApk);
      assert.deepStrictEqual(execCalls[1], [
        AAPT,
        ['add', dstApk, 'AndroidManifest.xml'],
        {cwd: path.dirname(manifest)},
      ]);
      assert.deepStrictEqual(openedTempDirs, []);
    });

    it('should repack the source apk with the compiled manifest if aapt cannot add it', async function () {
      failAaptCommand('add');
      await adb.insertManifest(manifest, srcApk, dstApk);
      assert.deepStrictEqual(await readZipEntries(dstApk), {
        'AndroidManifest.xml': 'compiled manifest',
        'classes.dex': 'dex',
      });
      assert.strictEqual(openedTempDirs.length, 1);
      assert.strictEqual(await fs.exists(openedTempDirs[0]), false);
    });

    it('should repack the source apk with the compiled manifest if aapt cannot be found', async function () {
      adb.initAapt = async () => {
        throw missingBinaryError('aapt');
      };
      await adb.insertManifest(manifest, srcApk, dstApk);
      assert.deepStrictEqual(execCalls, []);
      assert.deepStrictEqual(await readZipEntries(dstApk), {
        'AndroidManifest.xml': 'compiled manifest',
        'classes.dex': 'dex',
      });
      assert.strictEqual(openedTempDirs.length, 1);
      assert.strictEqual(await fs.exists(openedTempDirs[0]), false);
    });

    it('should remove the temporary folder if repacking fails', async function () {
      failAaptCommand('add');
      const archiveError = new Error('ENOSPC: no space left on device, write');
      currentToArchive = async () => {
        throw archiveError;
      };
      await assert.rejects(adb.insertManifest(manifest, srcApk, dstApk), (err: Error) => err === archiveError);
      assert.strictEqual(openedTempDirs.length, 1);
      assert.strictEqual(await fs.exists(openedTempDirs[0]), false);
    });

    it('should reject a source apk that is not a zip archive before creating the destination', async function () {
      await fs.writeFile(srcApk, 'not a zip archive', 'utf8');
      await assert.rejects(adb.insertManifest(manifest, srcApk, dstApk), (err: Error) => err.message.includes(srcApk));
      sinon.assert.notCalled(initAapt);
      assert.deepStrictEqual(execCalls, []);
      assert.strictEqual(await fs.exists(dstApk), false);
    });
  });
});
