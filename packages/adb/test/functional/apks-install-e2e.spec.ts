import assert from 'node:assert/strict';
import path from 'node:path';
import {before, describe, it} from 'node:test';

import {fs, tempDir, zip} from '@appium/support';
import {create, toBinary} from '@bufbuild/protobuf';

import {ADB} from '../../lib/adb.js';
import {BuildApksResultSchema, DeliveryType} from '../../lib/apks/proto/commands_pb.js';
import {APIDEMOS_PKG, E2E_TIMEOUT, getApiDemosPath} from './setup.js';

/** Wraps a full APK into a minimal single-variant .apks archive */
async function buildApks(apkPath: string, dstPath: string): Promise<void> {
  const root = await tempDir.openDir();
  try {
    const master = 'splits/base-master.apk';
    const toc = create(BuildApksResultSchema, {
      packageName: APIDEMOS_PKG,
      bundletool: {version: '1.18.3'},
      variant: [
        {
          targeting: {sdkVersionTargeting: {value: [{min: 21}]}},
          apkSet: [
            {
              moduleMetadata: {name: 'base', deliveryType: DeliveryType.INSTALL_TIME, targeting: {}},
              apkDescription: [
                {
                  path: master,
                  targeting: {sdkVersionTargeting: {value: [{min: 21}]}},
                  apkMetadataOneofValue: {case: 'splitApkMetadata', value: {}},
                },
              ],
            },
          ],
        },
      ],
    });
    await fs.mkdir(path.join(root, 'splits'), {recursive: true});
    await fs.writeFile(path.join(root, 'toc.pb'), toBinary(BuildApksResultSchema, toc));
    await fs.copyFile(apkPath, path.join(root, master));
    await fs.writeFile(dstPath, await zip.toInMemoryZip(root, {level: 0}));
  } finally {
    await fs.rimraf(root);
  }
}

describe('install .apks without bundletool', {timeout: E2E_TIMEOUT}, function () {
  let adb: ADB;
  let tmpRoot: string;
  let apksPath: string;

  before(async function () {
    adb = await ADB.createADB({adbExecTimeout: process.env.CI ? 60000 : 40000});
    tmpRoot = await tempDir.openDir();
    apksPath = path.join(tmpRoot, 'apidemos.apks');
    await buildApks(await getApiDemosPath(), apksPath);
  });

  it('should install the matching splits', async function () {
    if (await adb.isAppInstalled(APIDEMOS_PKG)) {
      await adb.uninstallApk(APIDEMOS_PKG);
    }
    await adb.installApks(apksPath, {grantPermissions: true});
    assert.equal(await adb.isAppInstalled(APIDEMOS_PKG), true);
    assert.match(await adb.shell(['pm', 'path', APIDEMOS_PKG]), /base\.apk/);
  });

  it('should dump the device spec in the bundletool JSON format', async function () {
    const specPath = path.join(tmpRoot, 'spec.json');
    await adb.getDeviceSpec(specPath);
    const spec = JSON.parse(await fs.readFile(specPath, 'utf8'));
    assert.equal(spec.sdkVersion, await adb.getApiLevel());
    assert.ok(spec.supportedAbis.length > 0);
    assert.ok(spec.screenDensity > 0);
  });
});
