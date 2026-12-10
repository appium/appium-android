import assert from 'node:assert/strict';
import {chmod} from 'node:fs/promises';
import path from 'node:path';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import {fs, tempDir} from '@appium/support';

import {InvalidBundleError, UnsupportedBundleError} from '../../lib/aab/errors.js';

type BuildFn = (aab: string, dst: string, opts: {aapt2Path: string}) => Promise<void>;

let buildImpl: BuildFn = async () => {};

mock.module('../../lib/aab/universal.js', {
  namedExports: {buildUniversalApk: (...args: Parameters<BuildFn>) => buildImpl(...args)},
});

const {ADB} = await import('../../lib/adb.js');

describe('extractUniversalApk', function () {
  let tmp: string;
  let aab: string;
  let keystore: string;
  let adb: InstanceType<typeof ADB>;
  let builds: {aab: string; dst: string; aapt2Path: string}[];
  let signedWithDefault: string[];
  let apksignerCalls: {args: string[]; env?: Record<string, string>}[];
  let home: string;
  const savedEnv = {...process.env};

  const addDebugKeystore = async () => {
    await fs.mkdir(path.join(home, '.android'), {recursive: true});
    const debugKeystore = path.join(home, '.android', 'debug.keystore');
    await fs.writeFile(debugKeystore, 'debug-ks');
    return debugKeystore;
  };

  beforeEach(async function () {
    tmp = await tempDir.openDir();
    // Make sure the debug keystore of the machine is not picked up
    home = path.join(tmp, 'home');
    await fs.mkdir(home, {recursive: true});
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    delete process.env.ANDROID_SDK_HOME;
    aab = path.join(tmp, 'app.aab');
    keystore = path.join(tmp, 'my.keystore');
    await fs.writeFile(aab, `aab-${Math.random()}`);
    await fs.writeFile(keystore, 'ks');
    builds = [];
    signedWithDefault = [];
    apksignerCalls = [];
    buildImpl = async (src, dst, {aapt2Path}) => {
      builds.push({aab: src, dst, aapt2Path});
      await fs.writeFile(dst, 'apk');
    };
    adb = new ADB();
    adb.initAapt2 = async () => ({}) as any;
    adb.binaries = {aapt2: 'aapt2'} as typeof adb.binaries;
    adb.signWithDefaultCert = async (apk: string) => {
      signedWithDefault.push(apk);
    };
    adb.executeApksigner = (async (args: string[], env?: Record<string, string>) => {
      apksignerCalls.push({args, env});
      return '';
    }) as typeof adb.executeApksigner;
  });

  afterEach(async function () {
    process.env = {...savedEnv};
    await fs.rimraf(tmp);
  });

  it('builds the apk and signs it with the default certificate', async function () {
    const result = await adb.extractUniversalApk(aab);
    assert.equal(path.basename(result), 'app.apk');
    assert.deepEqual(builds, [{aab, dst: result, aapt2Path: 'aapt2'}]);
    assert.deepEqual(signedWithDefault, [result]);
    assert.equal(apksignerCalls.length, 0);
  });

  it('signs with the local debug keystore if there is one and no keystore is given', async function () {
    const debugKeystore = await addDebugKeystore();
    const result = await adb.extractUniversalApk(aab);
    assert.equal(signedWithDefault.length, 0);
    assert.equal(apksignerCalls.length, 1);
    const {args, env} = apksignerCalls[0];
    assert.ok(args.includes(path.resolve(debugKeystore)));
    assert.equal(args[args.indexOf('--ks-key-alias') + 1], 'AndroidDebugKey');
    assert.equal(args.at(-1), result);
    assert.deepEqual(Object.values(env ?? {}), ['android', 'android']);
  });

  it(
    'skips an unreadable debug keystore and uses the next location',
    {skip: process.platform === 'win32' || process.getuid?.() === 0},
    async function () {
      const sdkHome = path.join(tmp, 'sdk-home');
      await fs.mkdir(path.join(sdkHome, '.android'), {recursive: true});
      const unreadable = path.join(sdkHome, '.android', 'debug.keystore');
      await fs.writeFile(unreadable, 'locked');
      await chmod(unreadable, 0o000);
      process.env.ANDROID_SDK_HOME = sdkHome;
      const debugKeystore = await addDebugKeystore();
      await adb.extractUniversalApk(aab);
      assert.ok(apksignerCalls[0].args.includes(path.resolve(debugKeystore)));
    },
  );

  it('prefers the given keystore over the debug one and caches them separately', async function () {
    await addDebugKeystore();
    const debugSigned = await adb.extractUniversalApk(aab);
    const custom = await adb.extractUniversalApk(aab, {
      keystore,
      keystorePassword: 'a',
      keyAlias: 'k',
      keyPassword: 'b',
    });
    assert.notEqual(custom, debugSigned);
    assert.ok(apksignerCalls[1].args.includes(path.resolve(keystore)));
  });

  it('signs with the custom keystore and keeps the passwords out of argv', async function () {
    const result = await adb.extractUniversalApk(aab, {
      keystore,
      keystorePassword: 'storeSecret',
      keyAlias: 'alias',
      keyPassword: 'keySecret',
    });
    assert.equal(signedWithDefault.length, 0);
    assert.equal(apksignerCalls.length, 1);
    const {args, env} = apksignerCalls[0];
    assert.ok(args.includes(path.resolve(keystore)));
    assert.equal(args[args.indexOf('--ks-key-alias') + 1], 'alias');
    assert.equal(args.at(-1), result);
    assert.ok(!args.some((a) => a.includes('storeSecret') || a.includes('keySecret')));
    assert.deepEqual(Object.values(env ?? {}).sort(), ['keySecret', 'storeSecret']);
  });

  it('caches the result per bundle and keystore', async function () {
    const first = await adb.extractUniversalApk(aab);
    assert.equal(await adb.extractUniversalApk(aab), first);
    assert.equal(builds.length, 1);
    const custom = await adb.extractUniversalApk(aab, {
      keystore,
      keystorePassword: 'a',
      keyAlias: 'alias',
      keyPassword: 'b',
    });
    assert.notEqual(custom, first);
    assert.equal(builds.length, 2);
  });

  it('does not cache and cleans up if the build fails', async function () {
    let workDir = '';
    buildImpl = async (_src, dst) => {
      workDir = path.dirname(dst);
      throw new Error('broken bundle');
    };
    await assert.rejects(adb.extractUniversalApk(aab), /Cannot build a universal \.apk.*broken bundle/);
    assert.ok(!(await fs.exists(workDir)));
    buildImpl = async (_src, dst) => {
      await fs.writeFile(dst, 'apk');
    };
    assert.ok(await fs.exists(await adb.extractUniversalApk(aab)));
  });

  it('keeps the typed errors of the conversion', async function () {
    buildImpl = async () => {
      throw new UnsupportedBundleError('something');
    };
    await assert.rejects(adb.extractUniversalApk(aab), UnsupportedBundleError);
    buildImpl = async () => {
      throw new InvalidBundleError('broken');
    };
    await assert.rejects(adb.extractUniversalApk(aab), InvalidBundleError);
  });

  it('does not fall back to jarsigner if apksigner fails with the custom keystore', async function () {
    let workDir = '';
    adb.executeApksigner = (async (_args: string[]) => {
      throw Object.assign(new Error('boom'), {stderr: 'apksigner is broken'});
    }) as typeof adb.executeApksigner;
    builds.length = 0;
    buildImpl = async (_src, dst) => {
      workDir = path.dirname(dst);
      await fs.writeFile(dst, 'apk');
    };
    await assert.rejects(
      adb.extractUniversalApk(aab, {keystore, keystorePassword: 'a', keyAlias: 'alias', keyPassword: 'b'}),
      /Could not sign with custom certificate.*apksigner is broken/,
    );
    assert.ok(!(await fs.exists(workDir)));
  });

  it('does not cache and cleans up if signing fails', async function () {
    let workDir = '';
    adb.signWithDefaultCert = async (apk: string) => {
      workDir = path.dirname(apk);
      throw new Error('cannot sign');
    };
    await assert.rejects(adb.extractUniversalApk(aab), /cannot sign/);
    assert.ok(!(await fs.exists(workDir)));
  });

  it('requires the keystore details', async function () {
    await assert.rejects(adb.extractUniversalApk(aab, {keystore}), /mandatory/);
    await assert.rejects(adb.extractUniversalApk(aab, {keystore: path.join(tmp, 'missing')}), /keystore file/);
    await assert.rejects(adb.extractUniversalApk(path.join(tmp, 'missing.aab')), /does not exist/);
  });
});
