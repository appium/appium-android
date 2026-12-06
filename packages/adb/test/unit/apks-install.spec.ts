import assert from 'node:assert/strict';
import path from 'node:path';
import {afterEach, before, beforeEach, describe, it} from 'node:test';

import {fs, tempDir, zip} from '@appium/support';
import {toBinary} from '@bufbuild/protobuf';
import sinon from 'sinon';

import {ADB} from '../../lib/adb.js';
import {BuildApksResultSchema} from '../../lib/apks/proto/commands_pb.js';
import {buildInstallArgs} from '../../lib/utils/index.js';
import {SYNTHETIC_TOCS, listTocApks} from '../support/synthetic-apks.js';

const GETPROP = '[ro.build.version.sdk]: [34]\n[ro.sf.lcd_density]: [420]\n';
const SHELLS: Record<string, string> = {
  getprop: GETPROP,
  'am get-config': 'abi: arm64-v8a\nconfig: en-rUS-v34',
  'pm list features': 'feature:android.hardware.camera',
  'dumpsys SurfaceFlinger': '',
  'service list': '',
  'cat /proc/meminfo': 'MemTotal: 1024 kB',
};

describe('installApks options', function () {
  let apksPath: string;
  let tmpRoot: string;
  let adb: ADB;
  let adbExec: sinon.SinonStub;

  before(async function () {
    tmpRoot = await tempDir.openDir();
    const content = path.join(tmpRoot, 'content');
    const toc = SYNTHETIC_TOCS['abi-splits']();
    await fs.mkdir(path.join(content, 'splits'), {recursive: true});
    await fs.writeFile(path.join(content, 'toc.pb'), toBinary(BuildApksResultSchema, toc));
    for (const apk of listTocApks(toc)) {
      await fs.writeFile(path.join(content, apk), '');
    }
    apksPath = path.join(tmpRoot, 'test.apks');
    await fs.writeFile(apksPath, await zip.toInMemoryZip(content, {level: 0}));
  });

  beforeEach(function () {
    adb = new ADB();
    adb.curDeviceId = 'emulator-5554';
    sinon.stub(adb, 'getApiLevel').resolves(34);
    sinon.stub(adb, 'isIncrementalInstallSupported').resolves(true);
    sinon.stub(adb, 'shell').callsFake((async (cmd: string[]) => SHELLS[cmd.join(' ')] ?? '') as any);
    adbExec = sinon.stub(adb, 'adbExec').resolves('Success');
  });

  afterEach(function () {
    sinon.restore();
  });

  const installArgs = () => adbExec.firstCall.args[0] as string[];

  it('installs with -r by default', async function () {
    await adb.installApks(apksPath);
    assert.equal(installArgs()[0], 'install-multiple');
    assert.deepEqual(
      installArgs().filter((a) => a.startsWith('-')),
      ['-r'],
    );
    assert.ok(installArgs().some((a) => a.endsWith('base-master.apk')));
  });

  it('forwards the install options', async function () {
    await adb.installApks(apksPath, {
      allowTestPackages: true,
      useSdcard: true,
      grantPermissions: true,
      allowDowngrade: true,
      replace: false,
      noIncremental: true,
    });
    assert.deepEqual(
      installArgs().filter((a) => a.startsWith('-')),
      ['-t', '-s', '-g', '-d', '--no-incremental'],
    );
  });

  it('does not pass --no-incremental if it is not supported', async function () {
    (adb.isIncrementalInstallSupported as sinon.SinonStub).resolves(false);
    await adb.installApks(apksPath, {noIncremental: true});
    assert.ok(!installArgs().includes('--no-incremental'));
  });

  it('fails if the output reports an install failure', async function () {
    adbExec.resolves('Failure [INSTALL_FAILED_TEST_ONLY]');
    await assert.rejects(adb.installApks(apksPath), /INSTALL_FAILED_TEST_ONLY/);
  });

  it('ignores an already installed app', async function () {
    adbExec.resolves('Failure [INSTALL_FAILED_ALREADY_EXISTS]');
    await assert.doesNotReject(adb.installApks(apksPath, {replace: false}));
  });
});

describe('buildInstallArgs', function () {
  it('adds -d for downgrades', function () {
    assert.deepEqual(buildInstallArgs(34, {allowDowngrade: true}), ['-r', '-d']);
  });
});
