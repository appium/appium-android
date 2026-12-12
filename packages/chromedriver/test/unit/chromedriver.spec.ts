import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import path from 'node:path';
import {describe, beforeEach, afterEach, it, before, mock} from 'node:test';
import {fileURLToPath} from 'node:url';

import {fs, node} from '@appium/support';
import sinon from 'sinon';

import * as utils from '../../lib/utils.js';

const FIXTURES_DIR = path.resolve(
  node.getModuleRootSync('appium-chromedriver', fileURLToPath(import.meta.url))!,
  'test',
  'fixtures',
);

let currentGetChromedriverBinaryPath: (...args: any[]) => any = utils.getChromedriverBinaryPath;
let currentGetChromeVersion: (...args: any[]) => any = utils.getChromeVersion;

mock.module('../../lib/utils.js', {
  namedExports: {
    ...utils,
    getChromedriverBinaryPath: (...args: any[]) => currentGetChromedriverBinaryPath(...args),
    getChromeVersion: (...args: any[]) => currentGetChromeVersion(...args),
  },
});

const {Chromedriver} = await import('../../lib/chromedriver.js');

describe('chromedriver', function () {
  let sandbox: sinon.SinonSandbox;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    // stubbed glob results are fake paths
    sandbox.stub(fs, 'stat').resolves({isFile: () => true} as any);
  });
  afterEach(function () {
    sandbox.restore();
    currentGetChromedriverBinaryPath = utils.getChromedriverBinaryPath;
    currentGetChromeVersion = utils.getChromeVersion;
  });

  describe('getCompatibleChromedriver', function () {
    describe('desktop', function () {
      it('should find generic binary', async function () {
        currentGetChromedriverBinaryPath = sandbox.stub().resolves('/path/to/chromedriver');

        const cd = new Chromedriver({allowUnverifiedExecutable: true});
        const binPath = await (cd as any).getCompatibleChromedriver();
        assert.strictEqual(binPath, '/path/to/chromedriver');
      });

      it('should search specified directory if provided', async function () {
        const cd = new Chromedriver({
          allowUnverifiedExecutable: true,
          executableDir: '/some/local/dir/for/chromedrivers',
        });

        currentGetChromeVersion = sandbox.stub().resolves('63.0.3239.99');
        sandbox.stub(fs, 'glob').resolves(['/some/local/dir/for/chromedrivers/chromedriver']);
        sandbox.stub(cd, '_execFunc').resolves({
          stdout: 'ChromeDriver 2.36.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
        } as any);

        const binPath = await (cd as any).getCompatibleChromedriver();
        assert.strictEqual(binPath, '/some/local/dir/for/chromedrivers/chromedriver');
      });
    });

    describe('Android', function () {
      let cd: InstanceType<typeof Chromedriver>;
      let getChromedriverBinaryPathSpy: sinon.SinonSpy;
      before(function () {
        cd = new Chromedriver({
          allowUnverifiedExecutable: true,
          adb: {
            getApiLevel: async () => 26,
          } as any,
        });
      });
      beforeEach(function () {
        getChromedriverBinaryPathSpy = sandbox
          .stub()
          .rejects(new Error('getChromedriverBinaryPath should not have been called'));
        currentGetChromedriverBinaryPath = getChromedriverBinaryPathSpy;
      });
      afterEach(function () {
        assert.strictEqual(getChromedriverBinaryPathSpy.called, false);
      });

      it('should find a compatible binary if only one binary exists', async function () {
        currentGetChromeVersion = sandbox.stub().resolves('63.0.3239.99');
        sandbox.stub(fs, 'glob').resolves(['/path/to/chromedriver']);
        sandbox.stub(cd, '_execFunc').resolves({
          stdout: 'ChromeDriver 2.36.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
        } as any);

        const binPath = await (cd as any).getCompatibleChromedriver();
        assert.strictEqual(binPath, '/path/to/chromedriver');
      });

      it('should find most recent compatible binary for older driver versions', async function () {
        currentGetChromeVersion = sandbox.stub().resolves('70.0.3029.42');
        sandbox
          .stub(fs, 'glob')
          .resolves([
            '/path/to/chromedriver-36',
            '/path/to/chromedriver-35',
            '/path/to/chromedriver-34',
            '/path/to/chromedriver-33',
            '/path/to/chromedriver-32',
          ]);
        const execStub = sandbox.stub(cd, '_execFunc');
        execStub
          .onCall(0)
          .resolves({
            stdout: 'ChromeDriver 2.36.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(1)
          .resolves({
            stdout: 'ChromeDriver 2.35.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(2)
          .resolves({
            stdout: 'ChromeDriver 2.34.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(3)
          .resolves({
            stdout: 'ChromeDriver 2.33.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(4)
          .resolves({
            stdout: 'ChromeDriver 2.32.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any);

        const binPath = await (cd as any).getCompatibleChromedriver();
        assert.strictEqual(binPath, '/path/to/chromedriver-36');
      });

      it('should correctly determine Chromedriver versions', async function () {
        sandbox
          .stub(fs, 'glob')
          .resolves([
            '/path/to/chromedriver-74.0.3729.6',
            '/path/to/chromedriver-36',
            '/path/to/chromedriver-35',
            '/path/to/chromedriver-34',
            '/path/to/chromedriver-33',
            '/path/to/chromedriver-32',
          ]);
        const execStub = sandbox.stub(cd, '_execFunc');
        execStub
          .onCall(0)
          .resolves({
            stdout: 'ChromeDriver 74.0.3729.6 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(1)
          .resolves({
            stdout: 'ChromeDriver 2.36.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(2)
          .resolves({
            stdout: 'ChromeDriver 2.35.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(3)
          .resolves({
            stdout: 'ChromeDriver 2.34.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(4)
          .resolves({
            stdout: 'ChromeDriver 2.33.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(5)
          .resolves({
            stdout: 'ChromeDriver 2.32.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any);

        const chromedrivers = await (cd as any).getChromedrivers(utils.CHROMEDRIVER_CHROME_MAPPING);
        const expectedVersions = ['74.0.3729.6', '2.36', '2.35', '2.34', '2.33', '2.32'];
        for (let i = 0; i < chromedrivers.length; i++) {
          const chromedriver = chromedrivers[i];
          const expectedVersion = expectedVersions[i];
          assert.strictEqual(chromedriver.version, expectedVersion);
          assert.notStrictEqual(chromedriver.minChromeVersion, null);
        }
      });

      it('should fail when chrome is too new', async function () {
        currentGetChromeVersion = sandbox.stub().resolves('10000.0.0.42');
        sandbox
          .stub(fs, 'glob')
          .resolves([
            '/path/to/chromedriver-9000',
            '/path/to/chromedriver-8999',
            '/path/to/chromedriver-36',
            '/path/to/chromedriver-35',
          ]);
        const execStub = sandbox.stub(cd, '_execFunc');
        execStub
          .onCall(0)
          .resolves({
            stdout: 'ChromeDriver 2.9000.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(1)
          .resolves({
            stdout: 'ChromeDriver 2.8999.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(2)
          .resolves({
            stdout: 'ChromeDriver 2.36.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any)
          .onCall(3)
          .resolves({
            stdout: 'ChromeDriver 2.35.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
          } as any);

        await assert.rejects((cd as any).getCompatibleChromedriver());
      });

      it('should search specified directory if provided', async function () {
        const cd = new Chromedriver({
          allowUnverifiedExecutable: true,
          adb: {
            getApiLevel: async () => 26,
          } as any,
          executableDir: '/some/local/dir/for/chromedrivers',
        });

        currentGetChromeVersion = sandbox.stub().resolves('63.0.3239.99');
        sandbox.stub(fs, 'glob').resolves(['/some/local/dir/for/chromedrivers/chromedriver']);
        sandbox.stub(cd, '_execFunc').resolves({
          stdout: 'ChromeDriver 2.36.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
        } as any);

        const binPath = await (cd as any).getCompatibleChromedriver();
        assert.strictEqual(binPath, '/some/local/dir/for/chromedrivers/chromedriver');
      });

      it('should use alternative mapping if provided', async function () {
        const cd = new Chromedriver({
          allowUnverifiedExecutable: true,
          adb: {
            getApiLevel: async () => 26,
          } as any,
          mappingPath: path.resolve(FIXTURES_DIR, 'alt-mapping.json'),
        });

        currentGetChromeVersion = sandbox.stub().resolves('63.0.3239.99');
        sandbox.stub(fs, 'glob').resolves(['/path/to/chromedriver-42']);
        sandbox.stub(cd, '_execFunc').resolves({
          stdout: 'ChromeDriver 2.42.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
        } as any);

        const binPath = await (cd as any).getCompatibleChromedriver();
        assert.strictEqual(binPath, '/path/to/chromedriver-42');
      });

      it('should use alternative mapping if provided even if semver is broken', async function () {
        const cd = new Chromedriver({
          allowUnverifiedExecutable: true,
          adb: {
            getApiLevel: async () => 26,
          } as any,
          mappingPath: path.resolve(FIXTURES_DIR, 'alt-mapping-nonsemver.json'),
        });
        currentGetChromeVersion = sandbox.stub().resolves('63.0.3239.99');
        sandbox.stub(fs, 'glob').resolves(['/path/to/chromedriver-42']);
        sandbox.stub(cd, '_execFunc').resolves({
          stdout: 'ChromeDriver 2.42.540469 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
        } as any);
        const binPath = await (cd as any).getCompatibleChromedriver();
        assert.strictEqual(binPath, '/path/to/chromedriver-42');
      });

      describe('Chrome and system WebView with different versions', function () {
        const installedVersions: Record<string, string> = {
          'com.google.android.webview': '155.0.7000.1',
          'com.android.chrome': '149.0.7827.5',
          'io.appium.android.apis': '6.0.0',
        };

        async function selectChromedriver(opts: Record<string, any>, caps: Record<string, any>): Promise<string> {
          const cd = new Chromedriver({
            allowUnverifiedExecutable: true,
            adb: {getApiLevel: async () => 34} as any,
            ...opts,
          });
          cd.capabilities = caps;
          currentGetChromeVersion = sandbox
            .stub()
            .callsFake(async (_adb, bundleId: string) => installedVersions[bundleId]);
          sandbox.stub(fs, 'glob').resolves(['/path/to/chromedriver-155', '/path/to/chromedriver-149']);
          sandbox.stub(cd, '_execFunc').callsFake(
            async (executable: string) =>
              ({
                stdout: executable.endsWith('155')
                  ? 'ChromeDriver 155.0.7000.0 (1881fd7f8641508feb5166b7cae561d87723cfa8)'
                  : 'ChromeDriver 149.0.7827.0 (1881fd7f8641508feb5166b7cae561d87723cfa8)',
              }) as any,
          );
          return await (cd as any).getCompatibleChromedriver();
        }

        it('should use the Chrome version for a Chrome browser session', async function () {
          const binPath = await selectChromedriver({}, {chromeOptions: {androidPackage: 'com.android.chrome'}});
          assert.strictEqual(binPath, '/path/to/chromedriver-149');
        });

        it('should use the Chrome version for a Chrome browser session with W3C capability names', async function () {
          const binPath = await selectChromedriver({}, {'goog:chromeOptions': {androidPackage: 'com.android.chrome'}});
          assert.strictEqual(binPath, '/path/to/chromedriver-149');
        });

        it('should use the WebView version for an app WebView session', async function () {
          const binPath = await selectChromedriver({}, {chromeOptions: {androidPackage: 'io.appium.android.apis'}});
          assert.strictEqual(binPath, '/path/to/chromedriver-155');
        });

        it('should prefer an explicit bundle id over the session package', async function () {
          const binPath = await selectChromedriver(
            {bundleId: 'com.google.android.webview'},
            {chromeOptions: {androidPackage: 'com.android.chrome'}},
          );
          assert.strictEqual(binPath, '/path/to/chromedriver-155');
        });

        it('should prefer the browser version from CDP details', async function () {
          const binPath = await selectChromedriver(
            {details: {info: {Browser: 'Chrome/155.0.7000.1'}}},
            {chromeOptions: {androidPackage: 'com.android.chrome'}},
          );
          assert.strictEqual(binPath, '/path/to/chromedriver-155');
        });
      });
    });
  });

  describe('getMostRecentChromedriver', function () {
    it('should get a value by default', function () {
      assert.strictEqual(typeof utils.getMostRecentChromedriver(), 'string');
    });
    it('should get the most recent version', function () {
      const mapping = {
        2.12: '36.0.1985',
        2.11: '36.0.1985',
        '2.10': '33.0.1751',
        2.9: '31.0.1650',
        2.8: '30.0.1573',
        2.7: '30.0.1573',
        2.6: '29.0.1545',
      };
      assert.strictEqual(utils.getMostRecentChromedriver(mapping), '2.12');
    });
    it('should handle broken semver', function () {
      const mapping = {
        2.12: '36.0.1985',
        'v2.11': '36.0.1985',
        '2.10.0.0': '33.0.1751',
        '2.9.3-beta': '31.0.1650',
        2.8: '30.0.1573',
        2.7: '30.0.1573',
        2.6: '29.0.1545',
      };
      assert.strictEqual(utils.getMostRecentChromedriver(mapping), '2.12');
    });
    it('should fail for empty mapping', function () {
      assert.throws(() => utils.getMostRecentChromedriver({}), /empty/);
    });
  });

  describe('stop process cleanup', function () {
    it('should escalate to SIGKILL and clean up listeners when SIGTERM times out', async function () {
      const cd = new Chromedriver({allowUnverifiedExecutable: true});
      sandbox.stub(cd.jwproxy, 'command').resolves({});
      const stopStub = sandbox.stub();
      stopStub.onFirstCall().rejects(new Error("Process didn't end after 20000ms (cmd: 'chromedriver')"));
      stopStub.onSecondCall().resolves();
      const removeAllListeners = sandbox.spy();
      cd.proc = {
        isRunning: true,
        stop: stopStub,
        removeAllListeners,
      } as any;

      await cd.stop();

      assert.strictEqual(stopStub.callCount, 2);
      assert.deepStrictEqual(stopStub.firstCall.args, ['SIGTERM', 20000]);
      assert.deepStrictEqual(stopStub.secondCall.args, ['SIGKILL', 5000]);
      assert.strictEqual(removeAllListeners.calledOnce, true);
      assert.strictEqual(cd.proc, null);
      assert.strictEqual(cd.state, Chromedriver.STATE_STOPPED);
    });

    it('should skip stop without warning when process is already not running', async function () {
      const cd = new Chromedriver({allowUnverifiedExecutable: true});
      sandbox.stub(cd.jwproxy, 'command').resolves({});
      const warnSpy = sandbox.spy(cd.log, 'warn');
      const stopStub = sandbox.stub();
      const removeAllListeners = sandbox.spy();
      cd.proc = {
        isRunning: false,
        stop: stopStub,
        removeAllListeners,
      } as any;

      await cd.stop();

      assert.strictEqual(stopStub.callCount, 0);
      assert.strictEqual(warnSpy.callCount, 0);
      assert.strictEqual(removeAllListeners.calledOnce, true);
      assert.strictEqual(cd.proc, null);
    });

    it('should log at debug and skip SIGKILL if process exits right before stop', async function () {
      const cd = new Chromedriver({allowUnverifiedExecutable: true});
      sandbox.stub(cd.jwproxy, 'command').resolves({});
      const warnSpy = sandbox.spy(cd.log, 'warn');
      const debugSpy = sandbox.spy(cd.log, 'debug');
      const removeAllListeners = sandbox.spy();
      const proc: any = {
        isRunning: true,
        removeAllListeners,
      };
      proc.stop = sandbox.stub().callsFake(async () => {
        proc.isRunning = false;
        throw new Error("Can't stop process; it's not currently running (cmd: 'chromedriver')");
      });
      cd.proc = proc;

      await cd.stop();

      assert.strictEqual(proc.stop.callCount, 1);
      assert.strictEqual(warnSpy.callCount, 0);
      assert.strictEqual(
        debugSpy.calledWithMatch("Can't stop process; it's not currently running (cmd: 'chromedriver')"),
        true,
      );
      assert.strictEqual(removeAllListeners.calledOnce, true);
      assert.strictEqual(cd.proc, null);
    });

    it('should log pid and still clean up listeners and proc reference when SIGKILL also fails', async function () {
      const cd = new Chromedriver({allowUnverifiedExecutable: true});
      sandbox.stub(cd.jwproxy, 'command').resolves({});
      const warnSpy = sandbox.spy(cd.log, 'warn');
      const stopStub = sandbox.stub();
      stopStub.onFirstCall().rejects(new Error("Process didn't end after 20000ms (cmd: 'chromedriver')"));
      stopStub.onSecondCall().rejects(new Error("Process didn't end after 5000ms (cmd: 'chromedriver')"));
      const removeAllListeners = sandbox.spy();
      cd.proc = {
        isRunning: true,
        pid: 4242,
        proc: {pid: 4242},
        stop: stopStub,
        removeAllListeners,
      } as any;

      await cd.stop();

      assert.strictEqual(stopStub.callCount, 2);
      assert.strictEqual(
        warnSpy.calledWithMatch("Chromedriver pid 4242 survived SIGKILL; leaving it for the next start's killAll"),
        true,
      );
      assert.strictEqual(removeAllListeners.calledOnce, true);
      assert.strictEqual(cd.proc, null);
      assert.strictEqual(cd.state, Chromedriver.STATE_STOPPED);
    });

    it('should use 10s SIGTERM timeout and escalate to SIGKILL during start failure cleanup', async function () {
      const cd = new Chromedriver({allowUnverifiedExecutable: true});
      cd.on(Chromedriver.EVENT_ERROR, () => {});
      const stopStub = sandbox.stub();
      stopStub.onFirstCall().rejects(new Error("Process didn't end after 10000ms (cmd: 'chromedriver')"));
      stopStub.onSecondCall().resolves();
      const removeAllListeners = sandbox.spy();
      cd.proc = {
        isRunning: true,
        stop: stopStub,
        removeAllListeners,
      } as any;

      await assert.rejects((cd as any).handleChromedriverStartFailure(new Error('start failed')), /start failed/);

      assert.strictEqual(stopStub.callCount, 2);
      assert.deepStrictEqual(stopStub.firstCall.args, ['SIGTERM', 10000]);
      assert.deepStrictEqual(stopStub.secondCall.args, ['SIGKILL', 5000]);
      assert.strictEqual(removeAllListeners.calledOnce, true);
      assert.strictEqual(cd.proc, null);
    });

    it('should not emit a warning on start failure when process is already not running', async function () {
      const cd = new Chromedriver({allowUnverifiedExecutable: true});
      cd.on(Chromedriver.EVENT_ERROR, () => {});
      const warnSpy = sandbox.spy(cd.log, 'warn');
      const stopStub = sandbox.stub();
      const removeAllListeners = sandbox.spy();
      cd.proc = {
        isRunning: false,
        stop: stopStub,
        removeAllListeners,
      } as any;

      await assert.rejects((cd as any).handleChromedriverStartFailure(new Error('spawn ENOENT')), /spawn ENOENT/);

      assert.strictEqual(stopStub.callCount, 0);
      assert.strictEqual(warnSpy.callCount, 0);
      assert.strictEqual(removeAllListeners.calledOnce, true);
      assert.strictEqual(cd.proc, null);
    });

    it('should clean up cleanly when exit listener nulls proc mid-stop', async function () {
      const cd = new Chromedriver({allowUnverifiedExecutable: true});
      sandbox.stub(cd.jwproxy, 'command').resolves({});
      const proc = Object.assign(new EventEmitter(), {
        isRunning: true,
        stop: sandbox.stub(),
      });
      proc.stop.callsFake(async () => {
        proc.isRunning = false;
        proc.emit('exit', 0, 'SIGTERM');
      });
      const removeAllListenersSpy = sandbox.spy(proc, 'removeAllListeners');
      cd.proc = proc as any;
      (cd as any).attachChromedriverProcessListeners({});

      await cd.stop();

      assert.strictEqual(proc.stop.callCount, 1);
      assert.strictEqual(removeAllListenersSpy.called, true);
      assert.strictEqual(cd.proc, null);
      assert.strictEqual(cd.state, Chromedriver.STATE_STOPPED);
    });

    it('should not clobber a reassigned proc in finally when cd.proc changes mid-stop', async function () {
      const cd = new Chromedriver({allowUnverifiedExecutable: true});
      sandbox.stub(cd.jwproxy, 'command').resolves({});
      const replacementProc = {
        isRunning: true,
        stop: sandbox.stub(),
        removeAllListeners: sandbox.spy(),
      } as any;
      const oldRemoveAllListeners = sandbox.spy();
      const stopStub = sandbox.stub().callsFake(async () => {
        cd.proc = replacementProc;
      });
      cd.proc = {
        isRunning: true,
        stop: stopStub,
        removeAllListeners: oldRemoveAllListeners,
      } as any;

      await cd.stop();

      assert.strictEqual(oldRemoveAllListeners.calledOnce, true);
      assert.strictEqual(cd.proc, replacementProc);
      assert.strictEqual(replacementProc.removeAllListeners.callCount, 0);
    });
  });
});
