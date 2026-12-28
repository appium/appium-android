import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import {fs} from '@appium/support';
import * as semver from 'semver';
import sinon from 'sinon';

import * as checksums from '../../lib/checksums.js';
import {CHROMEDRIVER_CHROME_MAPPING, getChromedriverBinaryPath} from '../../lib/utils.js';

let currentAssertKnownChromedriver: (...args: any[]) => any = checksums.assertKnownChromedriver;

mock.module('../../lib/checksums.js', {
  namedExports: {
    ...checksums,
    assertKnownChromedriver: (...args: any[]) => currentAssertKnownChromedriver(...args),
  },
});

const {getChromedrivers, getCompatibleChromedriver, getDriversMapping, initChromedriverPath, updateDriversMapping} =
  await import('../../lib/commands/binary.js');

function makeContext(props: Record<string, any> = {}): any {
  return {
    log: {
      debug: sinon.stub(),
      info: sinon.stub(),
      warn: sinon.stub(),
      errorWithException: (msg: string) => new Error(msg),
    },
    allowUnverifiedExecutable: true,
    executableDir: '/drivers',
    ...props,
  };
}

const cd = (executable: string, version: string, minChromeVersion: string | null) => ({
  executable,
  version,
  minChromeVersion,
});

describe('binary commands', function () {
  let sandbox: sinon.SinonSandbox;
  beforeEach(function () {
    sandbox = sinon.createSandbox();
  });
  afterEach(function () {
    sandbox.restore();
    currentAssertKnownChromedriver = checksums.assertKnownChromedriver;
  });

  describe('getDriversMapping', function () {
    it('should fall back to the static mapping if the custom file is missing or broken', async function () {
      const defaults = await getDriversMapping.call(makeContext());
      const exists = sandbox.stub(fs, 'exists').resolves(false);
      const ctx = makeContext({mappingPath: '/missing.json'});
      assert.deepStrictEqual(await getDriversMapping.call(ctx), defaults);

      exists.resolves(true);
      sandbox.stub(fs, 'readFile').resolves('{"2.46": ' as any);
      assert.deepStrictEqual(await getDriversMapping.call(ctx), defaults);
      sinon.assert.calledWithMatch(ctx.log.warn, /Error parsing mapping/);
    });

    it('should coerce the versions of a custom mapping', async function () {
      sandbox.stub(fs, 'exists').resolves(true);
      const json = {'120.0.6099.109': '120', '2.46': '71.0.3578', '1.0': 'not-a-version'};
      const readFile = sandbox.stub(fs, 'readFile').resolves(JSON.stringify(json) as any);
      const ctx = makeContext({mappingPath: '/custom.json'});
      const mapping = await getDriversMapping.call(ctx);
      assert.strictEqual(mapping['120.0.6099.109'], '120.0.0');
      assert.strictEqual(mapping['2.46'], '71.0.3578');
      sinon.assert.calledWithExactly(ctx.log.info, `'not-a-version' is not a valid version number. Skipping it`);
      sinon.assert.calledOnceWithExactly(readFile, '/custom.json', 'utf8');
    });
  });

  describe('getChromedrivers', function () {
    let ctx: any;
    let outputs: Record<string, any>;
    beforeEach(function () {
      outputs = {};
      sandbox.stub(fs, 'glob').callsFake((async () => Object.keys(outputs)) as any);
      sandbox.stub(fs, 'stat').resolves({isFile: () => true} as any);
      ctx = makeContext({
        _execFunc: sinon.stub().callsFake(async (exe: string) => {
          if (outputs[exe] instanceof Error) {
            throw outputs[exe];
          }
          return {stdout: outputs[exe], stderr: ''};
        }),
      });
    });

    it('should use the version banner of a driver that timed out or failed after startup', async function () {
      outputs = {
        '/drivers/slow': Object.assign(new Error("'chromedriver --version' timed out after 5000ms"), {
          stdout: 'ChromeDriver 114.0.5735.90 (386bc09e8f4f2e025eddae123f36f6263096ae49)',
        }),
        '/drivers/started': Object.assign(new Error('Command failed with code 1'), {
          stdout: 'Starting ChromeDriver 115.0.5790.102 (90a8b9d8e0b1c7a4c8a4e6b6b0e2f5c9e1a2b3c4) on port 9515',
        }),
      };
      assert.deepStrictEqual(await getChromedrivers.call(ctx, {}), [
        cd('/drivers/started', '115.0.5790.102', '115'),
        cd('/drivers/slow', '114.0.5735.90', '114'),
      ]);
      sinon.assert.calledWithExactly(ctx._execFunc, '/drivers/slow', ['--version'], {timeout: 5000});
    });

    it('should skip broken drivers and keep the healthy ones', async function () {
      outputs = {
        '/drivers/good': 'ChromeDriver 114.0.5735.90 (386bc09e8f4f2e025eddae123f36f6263096ae49)',
        '/drivers/crashed': Object.assign(new Error('Command failed with code 1'), {stdout: '', stderr: 'Segfault'}),
        '/drivers/garbage': 'not a chromedriver',
        '/drivers/hung': new Error("'chromedriver --version' timed out after 5000ms"),
      };
      assert.deepStrictEqual(await getChromedrivers.call(ctx, {}), [cd('/drivers/good', '114.0.5735.90', '114')]);
      sinon.assert.calledThrice(ctx.log.warn);
      sinon.assert.calledWithMatch(
        ctx.log.warn,
        /^Cannot retrieve version number from 'crashed'.*Command failed with code 1/,
      );
      sinon.assert.calledWithMatch(
        ctx.log.warn,
        /^Cannot retrieve version number from 'garbage'.*Cannot parse the version string\nStdout: not a chromedriver/,
      );
      sinon.assert.calledWithMatch(
        ctx.log.warn,
        /^Cannot retrieve version number from 'hung'.*Cannot parse the version string$/,
      );
    });

    it('should skip a driver that fails the checksum verification', async function () {
      outputs = {
        '/drivers/unknown': 'ChromeDriver 115.0.5790.102 (90a8b9d8e0b1c7a4c8a4e6b6b0e2f5c9e1a2b3c4)',
        '/drivers/known': 'ChromeDriver 114.0.5735.90 (386bc09e8f4f2e025eddae123f36f6263096ae49)',
      };
      const assertKnown = sinon.stub().resolves();
      assertKnown.withArgs('/drivers/unknown').rejects(new Error('unknown checksum'));
      currentAssertKnownChromedriver = assertKnown;
      ctx.allowUnverifiedExecutable = false;
      assert.deepStrictEqual(await getChromedrivers.call(ctx, {}), [cd('/drivers/known', '114.0.5735.90', '114')]);
      sinon.assert.calledTwice(assertKnown);
      sinon.assert.calledWithExactly(ctx.log.warn, `Skipping '/drivers/unknown': unknown checksum`);
      sinon.assert.neverCalledWith(ctx._execFunc, '/drivers/unknown');
    });
  });

  describe('updateDriversMapping', function () {
    const newMapping = {'999.0.0.1': '999'};
    afterEach(function () {
      delete CHROMEDRIVER_CHROME_MAPPING['999.0.0.1'];
    });

    it('should write the mapping into an existing file', async function () {
      sandbox.stub(fs, 'exists').resolves(true);
      const writeFile = sandbox.stub(fs, 'writeFile').resolves();
      await updateDriversMapping.call(makeContext({mappingPath: '/m.json'}), newMapping);
      sinon.assert.calledOnceWithExactly(writeFile, '/m.json', JSON.stringify(newMapping, null, 2), 'utf8');
      assert.strictEqual(CHROMEDRIVER_CHROME_MAPPING['999.0.0.1'], undefined);
    });

    it('should update the static mapping if the file cannot be written', async function () {
      sandbox.stub(fs, 'exists').resolves(true);
      sandbox.stub(fs, 'writeFile').rejects(new Error('EROFS'));
      await updateDriversMapping.call(makeContext({mappingPath: '/m.json'}), newMapping);
      assert.strictEqual(CHROMEDRIVER_CHROME_MAPPING['999.0.0.1'], '999');
    });

    it('should update the static mapping if the file does not exist', async function () {
      sandbox.stub(fs, 'exists').resolves(false);
      const writeFile = sandbox.stub(fs, 'writeFile');
      await updateDriversMapping.call(makeContext({mappingPath: '/m.json'}), newMapping);
      sinon.assert.notCalled(writeFile);
      assert.strictEqual(CHROMEDRIVER_CHROME_MAPPING['999.0.0.1'], '999');
    });
  });

  describe('getCompatibleChromedriver', function () {
    const drivers = [
      cd('/d/cd121', '121.0.6167.85', '121'),
      cd('/d/cd120', '120.0.6099.109', '120'),
      cd('/d/cd2.46', '2.46', '71.0.3578'),
    ];
    function makeSelectionContext(chromeVersion: string | null, props: Record<string, any> = {}) {
      return makeContext({
        adb: {},
        getDriversMapping: sinon.stub().resolves({'121.0.6167.85': '121', '120.0.6099.109': '120'}),
        getChromedrivers: sinon.stub().resolves(drivers),
        updateDriversMapping: sinon.stub().resolves(),
        getChromeVersion: sinon.stub().resolves(chromeVersion ? semver.coerce(chromeVersion) : null),
        storageClient: null,
        ...props,
      });
    }

    it('should choose the newest driver if the build check is disabled', async function () {
      const ctx = makeSelectionContext('70.0.3538.110', {disableBuildCheck: true});
      assert.strictEqual(await getCompatibleChromedriver.call(ctx), '/d/cd121');
      sinon.assert.notCalled(ctx.getChromeVersion);
    });

    it('should choose the newest driver if the Chrome version is unknown', async function () {
      assert.strictEqual(await getCompatibleChromedriver.call(makeSelectionContext(null)), '/d/cd121');
    });

    for (const [condition, version, props, error] of [
      ['the Chrome version is unknown', null, {}, /cannot be determined/],
      ['the build check is disabled', '120.0.6099.71', {disableBuildCheck: true}, /chromedriverDisableBuildCheck/],
    ] as const) {
      it(`should fail if there are no drivers to fall back to and ${condition}`, async function () {
        const ctx = makeSelectionContext(version, {getChromedrivers: sinon.stub().resolves([]), ...props});
        await assert.rejects(getCompatibleChromedriver.call(ctx), error);
      });
    }

    it('should record discovered drivers missing in the mapping', async function () {
      const ctx = makeSelectionContext('120.0.6099.71', {
        getChromedrivers: sinon.stub().resolves([cd('/d/new', '120.0.6099.200', '120'), ...drivers]),
      });
      assert.strictEqual(await getCompatibleChromedriver.call(ctx), '/d/new');
      sinon.assert.calledOnceWithExactly(ctx.updateDriversMapping, {
        '121.0.6167.85': '121',
        '120.0.6099.109': '120',
        '120.0.6099.200': '120',
      });
    });

    describe('storage sync', function () {
      it('should download a matching driver and select it', async function () {
        const getChromedrivers = sinon.stub().resolves(drivers);
        getChromedrivers.onSecondCall().resolves([cd('/d/cd122', '122.0.6261.94', '122'), ...drivers]);
        const storageClient = {
          retrieveMapping: sinon.stub().resolves({
            '122.0.6261.94/chromedriver-linux64.zip': {version: '122.0.6261.94', minBrowserVersion: '122'},
            '123.0.6312.58/chromedriver-linux64.zip': {version: '123.0.6312.58', minBrowserVersion: '123'},
          }),
          syncDrivers: sinon.stub().resolves(['122.0.6261.94/chromedriver-linux64.zip']),
        };
        const ctx = makeSelectionContext('122.0.6261.64', {storageClient, getChromedrivers});
        assert.strictEqual(await getCompatibleChromedriver.call(ctx), '/d/cd122');
        sinon.assert.calledOnceWithExactly(storageClient.retrieveMapping, false);
        sinon.assert.calledOnceWithExactly(storageClient.syncDrivers, {minBrowserVersion: 122});
        sinon.assert.calledWithMatch(ctx.updateDriversMapping, {'122.0.6261.94': '122'});
        sinon.assert.neverCalledWithMatch(ctx.updateDriversMapping, {'123.0.6312.58': '123'});
      });

      it('should only load release notes for Chrome versions that need them', async function () {
        for (const [chromeVersion, areNotesNeeded] of [
          ['73.0.3683.75', true],
          ['74.0.3729.112', false],
        ] as const) {
          const storageClient = {retrieveMapping: sinon.stub().resolves({}), syncDrivers: sinon.stub().resolves([])};
          const ctx = makeSelectionContext(chromeVersion, {storageClient, getChromedrivers: sinon.stub().resolves([])});
          await assert.rejects(getCompatibleChromedriver.call(ctx), /No Chromedriver found/);
          sinon.assert.calledOnceWithExactly(storageClient.retrieveMapping, areNotesNeeded);
        }
      });

      it('should sync only once', async function () {
        const storageClient = {
          retrieveMapping: sinon.stub().resolves({k: {version: '122.0.6261.94', minBrowserVersion: '122'}}),
          syncDrivers: sinon.stub().resolves(['k']),
        };
        const ctx = makeSelectionContext('122.0.6261.64', {storageClient});
        await assert.rejects(getCompatibleChromedriver.call(ctx), /No Chromedriver found/);
        sinon.assert.calledOnce(storageClient.syncDrivers);
        sinon.assert.calledTwice(ctx.getChromedrivers);
      });

      async function assertNoMatchingChromedriverError(ctx: any, withHint: boolean) {
        await assert.rejects(getCompatibleChromedriver.call(ctx), (e: Error) => {
          assert.match(e.message, /No Chromedriver found/);
          (withHint ? assert.match : assert.doesNotMatch)(e.message, /automated chromedrivers download/);
          return true;
        });
      }

      it('should omit the autodownload hint if a storage client is set (no drivers synced)', async function () {
        const storageClient = {retrieveMapping: sinon.stub().resolves({}), syncDrivers: sinon.stub().resolves([])};
        await assertNoMatchingChromedriverError(makeSelectionContext('122.0.6261.64', {storageClient}), false);
      });

      it('should omit the autodownload hint if a storage client is set (sync failed)', async function () {
        const storageClient = {
          retrieveMapping: sinon.stub().resolves({}),
          syncDrivers: sinon.stub().rejects(new Error('ETIMEDOUT')),
        };
        await assertNoMatchingChromedriverError(makeSelectionContext('122.0.6261.64', {storageClient}), false);
      });

      it('should suggest the autodownload if no storage client is set', async function () {
        await assertNoMatchingChromedriverError(makeSelectionContext('122.0.6261.64', {storageClient: null}), true);
      });
    });
  });

  describe('initChromedriverPath', function () {
    it('should reuse an already verified executable', async function () {
      const exists = sandbox.stub(fs, 'exists').resolves(false);
      const ctx = makeContext({chromedriver: '/d/cd', executableVerified: true});
      assert.strictEqual(await initChromedriverPath.call(ctx), '/d/cd');
      sinon.assert.notCalled(exists);
    });

    it('should verify an already verified executable again on reuse', async function () {
      const assertKnown = sinon.stub().resolves();
      currentAssertKnownChromedriver = assertKnown;
      const ctx = makeContext({chromedriver: '/d/cd', executableVerified: true, allowUnverifiedExecutable: false});
      assert.strictEqual(await initChromedriverPath.call(ctx), '/d/cd');
      sinon.assert.calledOnceWithExactly(assertKnown, '/d/cd');

      assertKnown.rejects(new Error('unknown checksum'));
      await assert.rejects(initChromedriverPath.call(ctx), /unknown checksum/);
      sinon.assert.calledTwice(assertKnown);
    });

    it('should not mark the executable verified if the checksum verification fails', async function () {
      sandbox.stub(fs, 'exists').resolves(true);
      const assertKnown = sinon.stub().rejects(new Error('unknown checksum'));
      currentAssertKnownChromedriver = assertKnown;
      const ctx = makeContext({
        allowUnverifiedExecutable: false,
        getCompatibleChromedriver: sinon.stub().resolves('/d/cd120'),
      });
      await assert.rejects(initChromedriverPath.call(ctx), /unknown checksum/);
      sinon.assert.calledOnceWithExactly(assertKnown, '/d/cd120');
      assert.notStrictEqual(ctx.executableVerified, true);

      assertKnown.resolves();
      assert.strictEqual(await initChromedriverPath.call(ctx), '/d/cd120');
      assert.strictEqual(ctx.executableVerified, true);
    });

    it('should select a compatible executable and mark it verified', async function () {
      sandbox.stub(fs, 'exists').resolves(true);
      const ctx = makeContext({getCompatibleChromedriver: sinon.stub().resolves('/d/cd120')});
      assert.strictEqual(await initChromedriverPath.call(ctx), '/d/cd120');
      assert.strictEqual(ctx.chromedriver, '/d/cd120');
      assert.strictEqual(ctx.executableVerified, true);
    });

    it('should use the default binary if the system executable is requested', async function () {
      sandbox.stub(fs, 'exists').resolves(true);
      const ctx = makeContext({useSystemExecutable: true, getCompatibleChromedriver: sinon.stub().rejects()});
      assert.strictEqual(await initChromedriverPath.call(ctx), await getChromedriverBinaryPath());
    });

    it('should fail if the executable cannot be found', async function () {
      sandbox.stub(fs, 'exists').resolves(false);
      const ctx = makeContext({chromedriver: '/d/missing'});
      await assert.rejects(initChromedriverPath.call(ctx), /\/d\/missing, but it doesn't exist/);
      assert.notStrictEqual(ctx.executableVerified, true);
      ctx.chromedriver = undefined;
      ctx.getCompatibleChromedriver = sinon.stub().resolves('');
      await assert.rejects(initChromedriverPath.call(ctx), /Cannot determine a valid Chromedriver/);
    });
  });
});
