import assert from 'node:assert/strict';
import path from 'node:path';
import {afterEach, before, beforeEach, describe, it} from 'node:test';

import {fs, tempDir, zip} from '@appium/support';
import {toBinary, toJsonString} from '@bufbuild/protobuf';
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

  it('detects failures that have a diagnostic after the error code', async function () {
    adbExec.resolves('Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected]');
    await assert.rejects(adb.installApks(apksPath), /INSTALL_FAILED_VERSION_DOWNGRADE/);
  });

  it('ignores an already installed app', async function () {
    adbExec.resolves('Failure [INSTALL_FAILED_ALREADY_EXISTS]');
    await assert.doesNotReject(adb.installApks(apksPath, {replace: false}));
  });
});

describe('installApks sources', function () {
  let tmpRoot: string;
  let adb: ADB;
  let adbExec: sinon.SinonStub;
  const toc = SYNTHETIC_TOCS['abi-splits']();

  async function writeContent(dir: string, tocName: string, tocContent: Uint8Array | string): Promise<void> {
    await fs.mkdir(path.join(dir, 'splits'), {recursive: true});
    await fs.writeFile(path.join(dir, tocName), tocContent);
    for (const apk of listTocApks(toc)) {
      await fs.writeFile(path.join(dir, apk), '');
    }
  }

  before(async function () {
    tmpRoot = await tempDir.openDir();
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

  it('installs an archive with toc.json only', async function () {
    const content = path.join(tmpRoot, 'json-content');
    await writeContent(content, 'toc.json', toJsonString(BuildApksResultSchema, toc));
    const apks = path.join(tmpRoot, 'json.apks');
    await fs.writeFile(apks, await zip.toInMemoryZip(content, {level: 0}));
    await adb.installApks(apks);
    assert.ok((adbExec.firstCall.args[0] as string[]).some((a) => a.endsWith('base-master.apk')));
  });

  it('rejects an archive with both toc.pb and toc.json', async function () {
    const content = path.join(tmpRoot, 'both-content');
    await writeContent(content, 'toc.pb', toBinary(BuildApksResultSchema, toc));
    await fs.writeFile(path.join(content, 'toc.json'), toJsonString(BuildApksResultSchema, toc));
    const apks = path.join(tmpRoot, 'both.apks');
    await fs.writeFile(apks, await zip.toInMemoryZip(content, {level: 0}));
    await assert.rejects(adb.installApks(apks), /both toc\.pb and toc\.json/);
  });

  it('installs an unpacked .apks directory in place', async function () {
    const dir = path.join(tmpRoot, 'unpacked');
    await writeContent(dir, 'toc.pb', toBinary(BuildApksResultSchema, toc));
    await adb.installApks(dir);
    const apkArgs = (adbExec.firstCall.args[0] as string[]).filter((a) => a.endsWith('.apk'));
    assert.ok(apkArgs.length > 0);
    assert.ok(apkArgs.every((a) => a.startsWith(dir)));
    assert.ok(await fs.exists(dir), 'the directory must not be removed');
  });

  describe('getDeviceSpec', function () {
    it('creates missing parent folders', async function () {
      const specPath = path.join(tmpRoot, 'nested', 'dir', 'spec.json');
      await adb.getDeviceSpec(specPath);
      assert.equal(JSON.parse(await fs.readFile(specPath, 'utf8')).sdkVersion, 34);
    });

    it('does not overwrite an existing file', async function () {
      const specPath = path.join(tmpRoot, 'existing.json');
      await fs.writeFile(specPath, 'keep');
      await assert.rejects(adb.getDeviceSpec(specPath), /already exists/);
      assert.equal(await fs.readFile(specPath, 'utf8'), 'keep');
    });
  });
});

describe('buildInstallArgs', function () {
  it('adds -d for downgrades', function () {
    assert.deepEqual(buildInstallArgs(34, {allowDowngrade: true}), ['-r', '-d']);
  });
});
