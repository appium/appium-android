import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {ADB} from 'appium-adb';
import {BaseDriver} from 'appium/driver.js';
import sinon from 'sinon';

import {MediaStream} from '../../lib/commands/media-stream/stream.js';
import {AndroidDriver, type AndroidDriverOpts, type W3CAndroidDriverCaps} from '../../lib/driver.js';

describe('ADB server host capabilities', function () {
  class DirectBaseDriver extends AndroidDriver {
    override async createSession(w3cCapabilities: W3CAndroidDriverCaps) {
      return await BaseDriver.prototype.createSession.call(this, w3cCapabilities);
    }
  }

  const cases: [string, {'appium:adbHost'?: string; 'appium:remoteAdbHost'?: string}, string | undefined][] = [
    ['adbHost', {'appium:adbHost': 'localhost'}, 'localhost'],
    ['legacy remoteAdbHost', {'appium:remoteAdbHost': 'legacy.example'}, 'legacy.example'],
    ['both names', {'appium:adbHost': 'new.example', 'appium:remoteAdbHost': 'legacy.example'}, 'new.example'],
    ['empty legacy name', {'appium:adbHost': 'new.example', 'appium:remoteAdbHost': ''}, 'new.example'],
    ['empty new name', {'appium:adbHost': '', 'appium:remoteAdbHost': 'legacy.example'}, 'legacy.example'],
    ['both names empty', {'appium:adbHost': '', 'appium:remoteAdbHost': ''}, undefined],
    ['neither name', {}, undefined],
  ];
  for (const [name, caps, expected] of cases) {
    it(`should resolve ${name} consistently after a direct BaseDriver session`, async function () {
      const driver = new DirectBaseDriver();
      const warn = sinon.spy(driver.log, 'warn');
      const createADB = sinon.stub(ADB, 'createADB').resolves(new ADB());
      try {
        const [, sessionCaps] = await driver.createSession({
          alwaysMatch: {platformName: 'Android', 'appium:automationName': 'UiAutomator2', 'appium:adbPort': 5038},
          firstMatch: [caps],
        });
        assert.equal(driver.getAdbHost(), expected);
        await driver.createADB();
        assert.equal(createADB.callCount, 1);
        assert.equal(createADB.firstCall.args[0]?.remoteAdbHost, expected);
        assert.equal(createADB.firstCall.args[0]?.adbPort, 5038);
        assert.equal(sessionCaps.adbHost, caps['appium:adbHost']);
        assert.equal(sessionCaps.remoteAdbHost, caps['appium:remoteAdbHost']);
        assert.equal(driver.opts.adbHost, caps['appium:adbHost']);
        assert.equal(driver.opts.remoteAdbHost, caps['appium:remoteAdbHost']);
        assert.equal(warn.calledWithMatch(/remoteAdbHost.*deprecated/), Boolean(caps['appium:remoteAdbHost']));
      } finally {
        createADB.restore();
        warn.restore();
        await driver.deleteSession();
      }
    });
  }

  it('should prefer a session host to a driver default supplied under the other name', async function () {
    const opts = {adbHost: 'default.example'} as AndroidDriverOpts;
    const driver = new DirectBaseDriver(opts);
    try {
      await driver.createSession({
        alwaysMatch: {
          platformName: 'Android',
          'appium:automationName': 'UiAutomator2',
          'appium:remoteAdbHost': 'session.example',
        },
        firstMatch: [{}],
      });
      assert.equal(driver.getAdbHost(), 'session.example');
      assert.equal(driver.opts.adbHost, 'default.example');
    } finally {
      await driver.deleteSession();
    }
  });

  const defaultHostCases = [
    ['adbHost', 'adbHost', {}],
    ['remoteAdbHost', 'remoteAdbHost', {}],
    ['adbHost with a different legacy default', 'adbHost', {remoteAdbHost: 'legacy.example'}],
  ] as const;
  for (const [name, capability, otherOpts] of defaultHostCases) {
    it(`should retain the driver default for ${name} when the session supplies an empty ${capability}`, async function () {
      const opts = {...otherOpts, [capability]: 'lab.example'} as AndroidDriverOpts;
      const driver = new DirectBaseDriver(opts);
      const createADB = sinon.stub(ADB, 'createADB').resolves(new ADB());
      try {
        const [, sessionCaps] = await driver.createSession({
          alwaysMatch: {
            platformName: 'Android',
            'appium:automationName': 'UiAutomator2',
            [`appium:${capability}`]: '',
          },
          firstMatch: [{}],
        });
        assert.equal(sessionCaps[capability], '');
        assert.equal(driver.opts[capability], '');
        assert.equal(driver.getAdbHost(), 'lab.example');
        await driver.createADB();
        assert.equal(createADB.firstCall.args[0]?.remoteAdbHost, 'lab.example');
      } finally {
        createADB.restore();
        await driver.deleteSession();
      }
    });
  }

  it('should reject a non-string adbHost before starting the session', async function () {
    const driver = new AndroidDriver();
    await assert.rejects(
      driver.createSession({
        alwaysMatch: {
          platformName: 'Android',
          'appium:automationName': 'UiAutomator2',
          // @ts-expect-error Exercise runtime validation of a malformed client request.
          'appium:adbHost': ['localhost'],
        },
      }),
      /adbHost.*string/i,
    );
    assert.equal(driver.sessionId, null);
  });
});

describe('AndroidDriver inheritance', function () {
  it('should attach commands to the prototype', function () {
    assert.ok(Object.hasOwn(AndroidDriver.prototype, 'mobileSetUiMode'));
    assert.ok(!Object.hasOwn(new AndroidDriver(), 'mobileSetUiMode'));
  });

  it('should allow descendants to override a command and call super', async function () {
    const baseStub = sinon.stub(AndroidDriver.prototype, 'getDeviceTime').resolves('base');
    try {
      class ChildDriver extends AndroidDriver {
        override async getDeviceTime(...args: Parameters<AndroidDriver['getDeviceTime']>) {
          return `child:${await super.getDeviceTime(...args)}`;
        }
      }
      assert.strictEqual(await new ChildDriver().getDeviceTime(), 'child:base');
      assert.ok(baseStub.calledOnce);
    } finally {
      baseStub.restore();
    }
  });

  it('should call the parent implementation in the log overrides', async function () {
    const driver = new AndroidDriver();
    assert.ok((await driver.getLogTypes()).includes('logcat'));
  });
});

describe('deleteSession', function () {
  it('removes remaining handlers and preserves the startup error in a downstream driver', async function () {
    const driver = new AndroidDriver();
    driver.sessionId = 'test-session';
    const remove = sinon.stub().resolves(true);
    remove.onFirstCall().rejects(new Error('WebSocket removal failed'));
    driver.server = {
      getWebSocketHandlers: sinon.stub().resolves({'/first': {}, '/second': {}}),
      removeWebSocketHandler: remove,
    } as unknown as AndroidDriver['server'];
    driver.adb = new ADB();
    const stopLogcat = sinon.stub(driver.adb, 'stopLogcat').rejects(new Error('logcat failed'));
    const warn = sinon.spy(driver.log, 'warn');
    const startupError = new Error('startup failed');
    const failStartup = async () => {
      await driver.deleteSession();
      throw startupError;
    };
    try {
      await assert.rejects(failStartup(), (err) => err === startupError);
      assert.deepEqual(remove.args, [['/first'], ['/second']]);
      sinon.assert.calledOnce(stopLogcat);
      sinon.assert.calledWithMatch(warn, /WebSocket removal failed/);
      sinon.assert.calledWithMatch(warn, /logcat failed/);
      assert.equal(driver.sessionId, null);
    } finally {
      warn.restore();
    }
  });

  it('waits for every stream before logcat shutdown and reports each failure', async function () {
    const driver = new AndroidDriver();
    driver.sessionId = 'test-session';
    const first = sinon.createStubInstance(MediaStream);
    const second = sinon.createStubInstance(MediaStream);
    first.stop.rejects(new Error('first stop failed'));
    let secondFinished = false;
    second.stop.callsFake(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      secondFinished = true;
      throw new Error('second stop failed');
    });
    driver._mediaStreams = new Map([
      ['first', first],
      ['second', second],
    ]);
    driver.adb = new ADB();
    let waited = false;
    sinon.stub(driver.adb, 'stopLogcat').callsFake(async () => {
      waited = secondFinished;
    });
    const warn = sinon.spy(driver.log, 'warn');
    try {
      await driver.deleteSession();
      sinon.assert.calledWithMatch(warn, /first stop failed/);
      sinon.assert.calledWithMatch(warn, /second stop failed/);
      assert.ok(waited);
      assert.equal(driver.sessionId, null);
    } finally {
      warn.restore();
    }
  });
});
