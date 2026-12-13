import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, beforeEach, afterEach} from 'node:test';
import type {TestContext} from 'node:test';

import * as support from '@appium/support';
import * as adbPkg from 'appium-adb';
import sinon from 'sinon';

import type * as DoctorChecksModule from '../../../lib/doctor/checks.js';
import {
  androidHomeCheck,
  javaHomeCheck,
  javaHomeValueCheck,
  optionalBundletoolCheck,
  optionalFfmpegCheck,
  optionalGstreamerCheck,
} from '../../../lib/doctor/checks.js';
import {resolveExecutablePath} from '../../../lib/doctor/utils.js';

const DOCTOR_CHECKS_PATH = '../../../lib/doctor/checks.js';

let importCounter = 0;
function importFresh(specifier: string) {
  return import(`${specifier}?mock=${importCounter++}`);
}

const {default: _supportDefault, ...supportNamedExports} = support;
const {default: _adbDefault, ...adbNamedExports} = adbPkg;

function makeLog(sandbox: sinon.SinonSandbox) {
  return {info: sandbox.stub(), warn: sandbox.stub(), debug: sandbox.stub(), error: sandbox.stub()} as any;
}

describe('doctor checks and utils', function () {
  const sandbox = sinon.createSandbox();
  let savedEnv: Record<string, string | undefined>;

  beforeEach(function () {
    savedEnv = {
      ANDROID_HOME: process.env.ANDROID_HOME,
      ANDROID_SDK_ROOT: process.env.ANDROID_SDK_ROOT,
      JAVA_HOME: process.env.JAVA_HOME,
    };
  });

  afterEach(function () {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
    sandbox.restore();
  });

  describe('resolveExecutablePath', function () {
    it('returns the executable path when it exists on disk', async function () {
      sandbox.stub(support.fs, 'which').withArgs('ffmpeg').resolves('/usr/bin/ffmpeg');
      sandbox.stub(support.fs, 'exists').withArgs('/usr/bin/ffmpeg').resolves(true);

      assert.strictEqual(await resolveExecutablePath('ffmpeg'), '/usr/bin/ffmpeg');
    });

    it('returns null when the binary does not exist on disk or lookup rejects', async function () {
      const whichStub = sandbox.stub(support.fs, 'which');
      const existsStub = sandbox.stub(support.fs, 'exists');

      whichStub.withArgs('gone').resolves('/gone/bin');
      existsStub.withArgs('/gone/bin').resolves(false);
      assert.strictEqual(await resolveExecutablePath('gone'), null);

      whichStub.withArgs('missing').rejects(new Error('not found'));
      assert.strictEqual(await resolveExecutablePath('missing'), null);
    });
  });

  describe('ANDROID_HOME and JAVA_HOME checks', function () {
    it('reports nok when the variable is unset, missing on disk, or points to a file', async function () {
      delete process.env.ANDROID_HOME;
      assert.deepStrictEqual(await androidHomeCheck.diagnose(), {
        ok: false,
        optional: false,
        message: 'ANDROID_HOME environment variable is NOT set!',
      });

      process.env.ANDROID_HOME = '/no/such/sdk';
      const existsStub = sandbox.stub(support.fs, 'exists').withArgs('/no/such/sdk').resolves(false);
      assert.deepStrictEqual(await androidHomeCheck.diagnose(), {
        ok: false,
        optional: false,
        message: "ANDROID_HOME is set to '/no/such/sdk' but this path does not exist!",
      });

      existsStub.withArgs('/some/file').resolves(true);
      sandbox
        .stub(support.fs, 'stat')
        .withArgs('/some/file')
        .resolves({isDirectory: () => false} as any);
      process.env.ANDROID_HOME = '/some/file';
      assert.deepStrictEqual(await androidHomeCheck.diagnose(), {
        ok: false,
        optional: false,
        message: 'ANDROID_HOME is expected to be a valid folder, got a file path instead',
      });
    });

    it('adds a Windows hint when path does not exist and contains %', async function (t) {
      process.env.JAVA_HOME = '%USERPROFILE%\\jdk';
      t.mock.module('@appium/support', {
        namedExports: {
          ...supportNamedExports,
          system: {...support.system, isWindows: () => true},
        },
      });
      sandbox.stub(support.fs, 'exists').withArgs('%USERPROFILE%\\jdk').resolves(false);
      const {javaHomeCheck: winJavaCheck} = (await importFresh(DOCTOR_CHECKS_PATH)) as typeof DoctorChecksModule;

      const result = await winJavaCheck.diagnose();
      assert.strictEqual(result.ok, false);
      assert.match(result.message, /Consider replacing all references to other environment variables/);
    });

    it('reports ok for an existing directory and exposes metadata', async function () {
      process.env.JAVA_HOME = '/opt/jdk';
      sandbox.stub(support.fs, 'exists').withArgs('/opt/jdk').resolves(true);
      sandbox
        .stub(support.fs, 'stat')
        .withArgs('/opt/jdk')
        .resolves({isDirectory: () => true} as any);

      assert.deepStrictEqual(await javaHomeCheck.diagnose(), {
        ok: true,
        optional: false,
        message: 'JAVA_HOME is set to: /opt/jdk',
      });
      assert.match(await javaHomeCheck.fix(), /JAVA_HOME/);
      assert.strictEqual(javaHomeCheck.hasAutofix(), false);
      assert.strictEqual(javaHomeCheck.isOptional(), false);
    });
  });

  describe('JavaHomeValueCheck', function () {
    it('reports nok when JAVA_HOME is unset or lacks bin/java', async function () {
      delete process.env.JAVA_HOME;
      let res = await javaHomeValueCheck.diagnose();
      assert.strictEqual(res.ok, false);
      assert.match(res.message, /JAVA_HOME.*must be set/);

      process.env.JAVA_HOME = '/opt/jdk';
      const javaBin = path.join('/opt/jdk', 'bin', `java${support.system.isWindows() ? '.exe' : ''}`);
      sandbox.stub(support.fs, 'exists').withArgs(javaBin).resolves(false);
      res = await javaHomeValueCheck.diagnose();
      assert.strictEqual(res.ok, false);
      assert.match(res.message, /is set to an invalid value/);
    });

    it('reports ok when bin/java exists and exposes metadata', async function () {
      process.env.JAVA_HOME = '/opt/jdk';
      const javaRel = path.join('bin', `java${support.system.isWindows() ? '.exe' : ''}`);
      sandbox.stub(support.fs, 'exists').withArgs(path.join('/opt/jdk', javaRel)).resolves(true);

      assert.deepStrictEqual(await javaHomeValueCheck.diagnose(), {
        ok: true,
        optional: false,
        message: `'${javaRel}' exists under '/opt/jdk'`,
      });
      assert.match(await javaHomeValueCheck.fix(), /JAVA_HOME/);
      assert.strictEqual(javaHomeValueCheck.hasAutofix(), false);
      assert.strictEqual(javaHomeValueCheck.isOptional(), false);
    });
  });

  describe('AndroidSdkCheck', function () {
    async function mockSdkCheck(
      t: TestContext,
      sdkRoot: string | undefined,
      getAndroidBinaryPathStub: sinon.SinonStub,
    ) {
      t.mock.module('appium-adb', {
        namedExports: {
          ...adbNamedExports,
          getSdkRootFromEnv: () => sdkRoot,
          getAndroidBinaryPath: getAndroidBinaryPathStub,
        },
      });
      const mod = (await importFresh(DOCTOR_CHECKS_PATH)) as typeof DoctorChecksModule;
      mod.androidSdkCheck.log = makeLog(sandbox);
      return mod.androidSdkCheck;
    }

    it('reports nok when ANDROID_HOME is unset', async function (t) {
      const check = await mockSdkCheck(t, undefined, sandbox.stub());
      assert.deepStrictEqual(await check.diagnose(), {
        ok: false,
        optional: false,
        message: 'adb, emulator could not be found because ANDROID_HOME is NOT set!',
      });
    });

    it('reports missing binaries when any SDK tool cannot be resolved', async function (t) {
      const getBin = sandbox.stub();
      getBin.withArgs('adb').resolves('/sdk/platform-tools/adb');
      getBin.withArgs('emulator').rejects(new Error('missing'));
      const check = await mockSdkCheck(t, '/sdk', getBin);

      assert.deepStrictEqual(await check.diagnose(), {
        ok: false,
        optional: false,
        message: "emulator could NOT be found in '/sdk'!",
      });
    });

    it('reports ok when adb and emulator both resolve and exposes metadata', async function (t) {
      const getBin = sandbox.stub();
      getBin.withArgs('adb').resolves('/sdk/platform-tools/adb');
      getBin.withArgs('emulator').resolves('/sdk/emulator/emulator');
      const check = await mockSdkCheck(t, '/sdk', getBin);

      assert.deepStrictEqual(await check.diagnose(), {
        ok: true,
        optional: false,
        message: "adb, emulator exist in '/sdk'",
      });
      assert.match(await check.fix(), /Android SDK/);
      assert.strictEqual(check.hasAutofix(), false);
      assert.strictEqual(check.isOptional(), false);
    });
  });

  describe('optional doctor checks', function () {
    it('handles OptionalBundletoolCheck presence and absence', async function () {
      const whichStub = sandbox.stub(support.fs, 'which');
      const existsStub = sandbox.stub(support.fs, 'exists');

      whichStub.withArgs('bundletool.jar').rejects(new Error('not found'));
      assert.deepStrictEqual(await optionalBundletoolCheck.diagnose(), {
        ok: false,
        optional: true,
        message: 'bundletool.jar cannot be found',
      });

      whichStub.withArgs('bundletool.jar').resolves('/usr/local/bin/bundletool.jar');
      existsStub.withArgs('/usr/local/bin/bundletool.jar').resolves(true);
      assert.deepStrictEqual(await optionalBundletoolCheck.diagnose(), {
        ok: true,
        optional: true,
        message: 'bundletool.jar is installed at: /usr/local/bin/bundletool.jar',
      });
      assert.match(await optionalBundletoolCheck.fix(), /bundletool\.jar/);
      assert.strictEqual(optionalBundletoolCheck.hasAutofix(), false);
      assert.strictEqual(optionalBundletoolCheck.isOptional(), true);
    });

    it('handles OptionalGstreamerCheck when both, one, or neither binary exists', async function () {
      const whichStub = sandbox.stub(support.fs, 'which');
      const existsStub = sandbox.stub(support.fs, 'exists');
      const gstBin = optionalGstreamerCheck.GSTREAMER_BINARY;
      const inspectBin = optionalGstreamerCheck.GST_INSPECT_BINARY;
      const missingResult = {
        ok: false,
        optional: true,
        message: `${gstBin} and/or ${inspectBin} cannot be found`,
      };

      whichStub.withArgs(gstBin).rejects(new Error('not found'));
      whichStub.withArgs(inspectBin).rejects(new Error('not found'));
      assert.deepStrictEqual(await optionalGstreamerCheck.diagnose(), missingResult);

      whichStub.withArgs(inspectBin).resolves(`/usr/bin/${inspectBin}`);
      existsStub.withArgs(`/usr/bin/${inspectBin}`).resolves(true);
      assert.deepStrictEqual(await optionalGstreamerCheck.diagnose(), missingResult);

      whichStub.withArgs(gstBin).resolves(`/usr/bin/${gstBin}`);
      existsStub.withArgs(`/usr/bin/${gstBin}`).resolves(true);
      whichStub.withArgs(inspectBin).rejects(new Error('not found'));
      assert.deepStrictEqual(await optionalGstreamerCheck.diagnose(), missingResult);

      whichStub.withArgs(inspectBin).resolves(`/usr/bin/${inspectBin}`);
      existsStub.withArgs(`/usr/bin/${inspectBin}`).resolves(true);
      assert.deepStrictEqual(await optionalGstreamerCheck.diagnose(), {
        ok: true,
        optional: true,
        message: `${gstBin} and ${inspectBin} are installed at: /usr/bin/${gstBin} and /usr/bin/${inspectBin}`,
      });
      assert.match(await optionalGstreamerCheck.fix(), /startMediaStream/);
      assert.strictEqual(optionalGstreamerCheck.hasAutofix(), false);
      assert.strictEqual(optionalGstreamerCheck.isOptional(), true);
    });

    it('handles OptionalFfmpegCheck presence and absence', async function () {
      const whichStub = sandbox.stub(support.fs, 'which');
      const existsStub = sandbox.stub(support.fs, 'exists');
      const ffmpegBin = optionalFfmpegCheck.FFMPEG_BINARY;

      whichStub.withArgs(ffmpegBin).rejects(new Error('not found'));
      assert.deepStrictEqual(await optionalFfmpegCheck.diagnose(), {
        ok: false,
        optional: true,
        message: `${ffmpegBin} cannot be found`,
      });

      whichStub.withArgs(ffmpegBin).resolves(`/usr/bin/${ffmpegBin}`);
      existsStub.withArgs(`/usr/bin/${ffmpegBin}`).resolves(true);
      assert.deepStrictEqual(await optionalFfmpegCheck.diagnose(), {
        ok: true,
        optional: true,
        message: `${ffmpegBin} exists at '/usr/bin/${ffmpegBin}'`,
      });
      assert.match(await optionalFfmpegCheck.fix(), /ffmpeg/i);
      assert.strictEqual(optionalFfmpegCheck.hasAutofix(), false);
      assert.strictEqual(optionalFfmpegCheck.isOptional(), true);
    });
  });
});
