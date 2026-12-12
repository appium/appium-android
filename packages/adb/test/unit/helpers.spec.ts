import assert from 'node:assert/strict';
import path from 'node:path';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import * as appiumSupport from '@appium/support';
import {fs, system, tempDir, zip} from '@appium/support';
import sinon from 'sinon';

import {MODULE_ROOT} from '../constants.js';

const realIsWindows = () => system.isWindows();
const realWhich = (...args: any[]) => fs.which(...(args as [string]));
let currentIsWindows: () => boolean = realIsWindows;
let currentWhich: (...args: any[]) => Promise<string> = realWhich;

// `default` is not a valid named export
const {default: _default, ...supportExports} = appiumSupport as Record<string, any>;
mock.module('@appium/support', {
  namedExports: {
    ...supportExports,
    system: {...system, isWindows: () => currentIsWindows()},
    fs: {...fs, which: (...args: any[]) => currentWhich(...args)},
  },
});

const {getJavaForOs, getJavaHome, getResourcePath, getSdkRootFromEnv, requireSdkRoot, unzipFile} =
  await import('../../lib/utils/helpers/index.js');

const ENV_NAMES = ['ANDROID_HOME', 'ANDROID_SDK_ROOT', 'JAVA_HOME'] as const;

describe('utils/helpers/sdk', function () {
  let savedEnv: Record<string, string | undefined>;
  let tmpRoot: string;

  beforeEach(async function () {
    savedEnv = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
    for (const name of ENV_NAMES) {
      delete process.env[name];
    }
    tmpRoot = await tempDir.openDir();
    getJavaHome.cache.clear();
    getJavaForOs.cache.clear();
  });

  afterEach(async function () {
    currentIsWindows = realIsWindows;
    currentWhich = realWhich;
    for (const name of ENV_NAMES) {
      if (savedEnv[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = savedEnv[name];
      }
    }
    getJavaHome.cache.clear();
    getJavaForOs.cache.clear();
    await fs.rimraf(tmpRoot);
  });

  async function makeDir(...parts: string[]): Promise<string> {
    const dir = path.join(tmpRoot, ...parts);
    await fs.mkdirp(dir);
    return dir;
  }

  async function makeFile(...parts: string[]): Promise<string> {
    const file = path.join(tmpRoot, ...parts);
    await fs.mkdirp(path.dirname(file));
    await fs.writeFile(file, '');
    return file;
  }

  describe('getSdkRootFromEnv', function () {
    it('should prefer ANDROID_HOME over ANDROID_SDK_ROOT', function () {
      process.env.ANDROID_HOME = '/opt/android-home';
      process.env.ANDROID_SDK_ROOT = '/opt/android-sdk-root';
      assert.equal(getSdkRootFromEnv(), '/opt/android-home');
    });

    it('should fall back to ANDROID_SDK_ROOT when ANDROID_HOME is empty', function () {
      process.env.ANDROID_HOME = '';
      process.env.ANDROID_SDK_ROOT = '/opt/android-sdk-root';
      assert.equal(getSdkRootFromEnv(), '/opt/android-sdk-root');
    });

    it('should return undefined when neither variable is set', function () {
      assert.equal(getSdkRootFromEnv(), undefined);
    });
  });

  describe('requireSdkRoot', function () {
    it('should return the custom root instead of the environment one', async function () {
      process.env.ANDROID_HOME = await makeDir('env-sdk');
      const customRoot = await makeDir('custom-sdk');
      assert.equal(await requireSdkRoot(customRoot), customRoot);
    });

    it('should return the environment root when no custom root is given', async function () {
      process.env.ANDROID_SDK_ROOT = await makeDir('env-sdk');
      assert.equal(await requireSdkRoot(), process.env.ANDROID_SDK_ROOT);
    });

    it('should reject naming both variables when no root is known', async function () {
      await assert.rejects(requireSdkRoot(), /Neither ANDROID_HOME nor ANDROID_SDK_ROOT/);
    });

    it('should reject with the path when the root does not exist', async function () {
      const missingRoot = path.join(tmpRoot, 'missing-sdk');
      await assert.rejects(requireSdkRoot(missingRoot), (err: Error) => {
        assert.ok(err.message.includes(`'${missingRoot}' does not exist`), err.message);
        return true;
      });
    });

    it('should reject with the path when the root is a file', async function () {
      const fileRoot = await makeFile('sdk.txt');
      await assert.rejects(requireSdkRoot(fileRoot), (err: Error) => {
        assert.ok(err.message.includes(`'${fileRoot}' must be a folder`), err.message);
        return true;
      });
    });
  });

  describe('getJavaHome', function () {
    it('should return JAVA_HOME when it is a folder', async function () {
      process.env.JAVA_HOME = await makeDir('jdk-17');
      assert.equal(await getJavaHome(), process.env.JAVA_HOME);
    });

    it('should reject when JAVA_HOME is not set', async function () {
      await assert.rejects(getJavaHome(), /JAVA_HOME environment variable is not set/);
    });

    it('should reject with the path when JAVA_HOME does not exist', async function () {
      process.env.JAVA_HOME = path.join(tmpRoot, 'missing-jdk');
      await assert.rejects(getJavaHome(), (err: Error) => {
        assert.ok(err.message.includes(`'${process.env.JAVA_HOME}' must exist`), err.message);
        return true;
      });
    });

    it('should reject with the path when JAVA_HOME is a file', async function () {
      process.env.JAVA_HOME = await makeFile('jdk.txt');
      await assert.rejects(getJavaHome(), (err: Error) => {
        assert.ok(err.message.includes(`'${process.env.JAVA_HOME}' must be a valid folder`), err.message);
        return true;
      });
    });
  });

  describe('getJavaForOs', function () {
    it('should return java from the bin folder of JAVA_HOME', async function () {
      currentIsWindows = () => false;
      const whichStub = sinon.stub().resolves('/usr/bin/java');
      currentWhich = whichStub;
      process.env.JAVA_HOME = await makeDir('jdk-17');
      const javaPath = await makeFile('jdk-17', 'bin', 'java');
      assert.equal(await getJavaForOs(), javaPath);
      assert.equal(whichStub.callCount, 0);
    });

    it('should look for java.exe under JAVA_HOME on Windows', async function () {
      currentIsWindows = () => true;
      currentWhich = sinon.stub().rejects(new Error('not found: java.exe'));
      process.env.JAVA_HOME = await makeDir('jdk-17');
      const javaPath = await makeFile('jdk-17', 'bin', 'java.exe');
      assert.equal(await getJavaForOs(), javaPath);
    });

    it('should fall back to PATH when JAVA_HOME has no java binary', async function () {
      currentIsWindows = () => false;
      const whichStub = sinon.stub().resolves('/usr/bin/java');
      currentWhich = whichStub;
      process.env.JAVA_HOME = await makeDir('jre-without-bin');
      assert.equal(await getJavaForOs(), '/usr/bin/java');
      assert.deepEqual(whichStub.firstCall.args, ['java']);
    });

    it('should fall back to PATH when JAVA_HOME is not set', async function () {
      currentIsWindows = () => false;
      currentWhich = sinon.stub().resolves('/usr/bin/java');
      assert.equal(await getJavaForOs(), '/usr/bin/java');
    });

    it('should reject with the JAVA_HOME bin folder when java is found nowhere', async function () {
      currentIsWindows = () => false;
      currentWhich = sinon.stub().rejects(new Error('not found: java'));
      process.env.JAVA_HOME = await makeDir('jre-without-bin');
      await assert.rejects(getJavaForOs(), (err: Error) => {
        assert.ok(err.message.startsWith(`The 'java' binary could not be found`), err.message);
        assert.ok(err.message.includes(`(${path.join(process.env.JAVA_HOME!, 'bin')})`), err.message);
        return true;
      });
    });

    it('should reject with the JAVA_HOME error when java is not in PATH and JAVA_HOME is not set', async function () {
      currentIsWindows = () => false;
      currentWhich = sinon.stub().rejects(new Error('not found: java'));
      await assert.rejects(getJavaForOs(), /\(The JAVA_HOME environment variable is not set for the current process\)/);
    });
  });
});

describe('utils/helpers/resource', function () {
  let tmpRoot: string;

  beforeEach(async function () {
    tmpRoot = await tempDir.openDir();
  });

  afterEach(async function () {
    await fs.rimraf(tmpRoot);
  });

  describe('getResourcePath', function () {
    it('should resolve the path relative to the appium-adb module root', async function () {
      const relPath = path.join('keys', 'testkey.pk8');
      assert.equal(await getResourcePath(relPath), path.resolve(MODULE_ROOT, relPath));
    });

    it('should reject naming the resource when it does not exist', async function () {
      await assert.rejects(getResourcePath(path.join('keys', 'missing.pem')), (err: Error) => {
        assert.ok(err.message.includes(`resource '${path.join('keys', 'missing.pem')}'`), err.message);
        assert.ok(err.message.includes(`'${MODULE_ROOT}'`), err.message);
        return true;
      });
    });
  });

  describe('unzipFile', function () {
    let zipPath: string;

    beforeEach(async function () {
      const srcRoot = path.join(tmpRoot, 'src');
      await fs.mkdirp(path.join(srcRoot, 'res'));
      await fs.writeFile(path.join(srcRoot, 'AndroidManifest.xml'), '<manifest/>');
      await fs.writeFile(path.join(srcRoot, 'res', 'strings.xml'), '<resources/>');
      zipPath = path.join(tmpRoot, 'archive', 'app.apk');
      await fs.mkdirp(path.dirname(zipPath));
      await fs.writeFile(zipPath, await zip.toInMemoryZip(srcRoot));
    });

    it('should extract next to the archive when no destination is given', async function () {
      await unzipFile(zipPath);
      assert.equal(await fs.readFile(path.join(path.dirname(zipPath), 'res', 'strings.xml'), 'utf8'), '<resources/>');
    });
  });
});
