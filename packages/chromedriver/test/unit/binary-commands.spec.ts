import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {fs} from '@appium/support';
import * as semver from 'semver';
import sinon from 'sinon';

import {
  getChromedrivers,
  getCompatibleChromedriver,
  getDriversMapping,
  initChromedriverPath,
  updateDriversMapping,
} from '../../lib/commands/binary.js';
import {CHROMEDRIVER_CHROME_MAPPING, getChromedriverBinaryPath} from '../../lib/utils.js';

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
      assert.deepStrictEqual(await getDriversMapping.call(ctx), {
        '120.0.6099.109': '120.0.0',
        '2.46': '71.0.3578',
        '1.0': 'not-a-version',
      });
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

    it('should fail if there are no drivers to fall back to', async function () {
      for (const [version, props, error] of [
        [null, {}, /cannot be determined/],
        ['120.0.6099.71', {disableBuildCheck: true}, /chromedriverDisableBuildCheck/],
      ] as const) {
        const ctx = makeSelectionContext(version, {getChromedrivers: sinon.stub().resolves([]), ...props});
        await assert.rejects(getCompatibleChromedriver.call(ctx), error);
      }
    });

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
        sinon.assert.calledOnceWithExactly(storageClient.syncDrivers, {minBrowserVersion: 122});
        sinon.assert.calledWithMatch(ctx.updateDriversMapping, {'122.0.6261.94': '122'});
        sinon.assert.neverCalledWithMatch(ctx.updateDriversMapping, {'123.0.6312.58': '123'});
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

      it('should fail without the autodownload hint if nothing was synced', async function () {
        for (const syncDrivers of [sinon.stub().resolves([]), sinon.stub().rejects(new Error('ETIMEDOUT'))]) {
          const storageClient = {retrieveMapping: sinon.stub().resolves({}), syncDrivers};
          const ctx = makeSelectionContext('122.0.6261.64', {storageClient});
          await assert.rejects(getCompatibleChromedriver.call(ctx), (e: Error) => {
            assert.match(e.message, /No Chromedriver found/);
            assert.doesNotMatch(e.message, /autodownload|automated/);
            return true;
          });
        }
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
