import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {ADB} from 'appium-adb';
import {BaseDriver, errors} from 'appium/driver.js';
import sinon from 'sinon';

import {ANDROID_DRIVER_CONSTRAINTS} from '../../lib/capabilities/constraints.js';
import type {AndroidDriverCaps, AndroidDriverOpts, W3CAndroidDriverCaps} from '../../lib/capabilities/types.js';
import {MediaStream} from '../../lib/commands/media-stream/stream.js';
import {AndroidDriver} from '../../lib/driver.js';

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

describe('App list capabilities', function () {
  const values: [string, string | string[] | null][] = [
    ['an array', ['one', 'two']],
    ['an empty array', []],
    ['a JSON array string', '["one", "two"]'],
    ['a plain string', 'one'],
    ['an empty string', ''],
    ['null', null],
  ];
  const notAList = /must provide a string or JSON Array/;
  const notStrings = /all array items must be strings/;
  const invalidValues: [unknown, RegExp][] = [
    [5, notAList],
    [0, notAList],
    [true, notAList],
    [false, notAList],
    [{}, notAList],
    [['one', 2], notStrings],
    [[null], notStrings],
    ['["one", 2]', notStrings],
  ];
  const alwaysMatch = {platformName: 'Android', 'appium:automationName': 'UiAutomator2'};
  for (const capName of ['otherApps', 'uninstallOtherPackages']) {
    for (const [valueName, value] of values) {
      it(`should accept ${capName} given as ${valueName}`, function () {
        const driver = new AndroidDriver();
        assert.ok(driver.validateDesiredCaps({platformName: 'Android', [capName]: value}));
      });
    }
    for (const [value, reason] of invalidValues) {
      it(`should reject ${capName} given as ${JSON.stringify(value)}`, function () {
        const driver = new AndroidDriver();
        assert.throws(
          () => driver.validateDesiredCaps({platformName: 'Android', [capName]: value}),
          (e: Error) => e.message.includes(capName) && reason.test(e.message),
        );
      });
    }
    it(`should fail session creation with an invalid argument error for a wrong ${capName}`, async function () {
      const driver = new AndroidDriver();
      await assert.rejects(
        driver.createSession({
          alwaysMatch: {...alwaysMatch, [`appium:${capName}`]: 5},
          firstMatch: [{}],
        }),
        (e: Error) => e instanceof errors.InvalidArgumentError && e.message.includes(capName),
      );
      assert.equal(driver.sessionId, null);
    });
    it(`should reject a wrong ${capName} in an unselected firstMatch candidate`, async function () {
      const driver = new AndroidDriver();
      await assert.rejects(
        // The UiAutomator2 driver calls the BaseDriver method directly
        BaseDriver.prototype.createSession.call(driver, {
          alwaysMatch,
          firstMatch: [{}, {[`appium:${capName}`]: 5}],
        }),
        (e: Error) => e instanceof errors.InvalidArgumentError && e.message.includes(capName),
      );
      assert.equal(driver.sessionId, null);
    });
    it(`should not check ${capName} in firstMatch candidates if validation is off`, async function () {
      const driver = new AndroidDriver(undefined, false);
      await driver.createSession({alwaysMatch, firstMatch: [{}, {[`appium:${capName}`]: 5}]});
      await driver.deleteSession();
    });
    it(`should use ${capName} of the selected firstMatch candidate only`, async function () {
      const driver = new AndroidDriver();
      const [, caps] = await driver.createSession({
        alwaysMatch,
        firstMatch: [{[`appium:${capName}`]: ['one']}, {[`appium:${capName}`]: 'two'}],
      });
      assert.deepEqual((caps as Record<string, unknown>)[capName], ['one']);
      assert.deepEqual((driver.opts as Record<string, unknown>)[capName], ['one']);
      await driver.deleteSession();
    });
  }

  // The build fails if one of the types below changes
  it('should type both capabilities as a string or an array of strings', function () {
    const opts = new AndroidDriver().opts as AndroidDriverOpts;
    const caps = {} as AndroidDriverCaps;
    const w3cCaps: NonNullable<W3CAndroidDriverCaps['alwaysMatch']> = {};
    const candidate: NonNullable<W3CAndroidDriverCaps['firstMatch']>[number] = {};

    opts.otherApps = caps.otherApps = w3cCaps['appium:otherApps'] = candidate['appium:otherApps'] = ['one'];
    opts.uninstallOtherPackages = caps.uninstallOtherPackages = 'two';
    w3cCaps['appium:uninstallOtherPackages'] = candidate['appium:uninstallOtherPackages'] = 'two';
    const lists: (string | string[] | undefined)[] = [
      opts.otherApps,
      caps.otherApps,
      w3cCaps['appium:otherApps'],
      candidate['appium:otherApps'],
    ];
    assert.deepEqual(lists, [['one'], ['one'], ['one'], ['one']]);

    const {firstMatch = []}: W3CAndroidDriverCaps = {firstMatch: [candidate]};
    const values: (string | string[] | undefined)[] = firstMatch.map((c) => c['appium:otherApps']);
    firstMatch.forEach((c) => values.push(c['appium:uninstallOtherPackages']));
    assert.deepEqual(values, [['one'], 'two']);
    assert.ok(firstMatch.some((c) => c['appium:otherApps']));
    assert.equal(
      firstMatch.find((c) => c['appium:uninstallOtherPackages']),
      candidate,
    );

    // @ts-expect-error A number is not allowed
    opts.otherApps = 5;
    // @ts-expect-error A number is not allowed
    opts.uninstallOtherPackages = 5;
    // @ts-expect-error A number is not allowed
    caps.otherApps = 5;
    // @ts-expect-error A number is not allowed
    caps.uninstallOtherPackages = 5;
    // @ts-expect-error A number is not allowed
    w3cCaps['appium:otherApps'] = 5;
    // @ts-expect-error A number is not allowed
    w3cCaps['appium:uninstallOtherPackages'] = 5;
    // @ts-expect-error A number is not allowed
    candidate['appium:otherApps'] = 5;
    // @ts-expect-error A number is not allowed
    candidate['appium:uninstallOtherPackages'] = 5;
  });

  it('should not declare constraint flags that do not exist', function () {
    // @ts-expect-error The constraint is empty
    assert.equal(ANDROID_DRIVER_CONSTRAINTS.otherApps.isArray, undefined);
    // @ts-expect-error The constraint is empty
    assert.equal(ANDROID_DRIVER_CONSTRAINTS.uninstallOtherPackages.isArray, undefined);
  });

  it('should allow descendants to narrow both constraints to a string', function () {
    const constraints = {
      ...ANDROID_DRIVER_CONSTRAINTS,
      otherApps: {isString: true},
      uninstallOtherPackages: {isString: true},
    } as const;
    class StringListDriver extends AndroidDriver<typeof constraints> {}
    const driver = new StringListDriver();
    driver.opts.otherApps = 'one';
    const otherApps: string | undefined = driver.opts.otherApps;
    assert.equal(otherApps, 'one');
  });

  it('should allow descendants to pass their options to the inherited commands', async function () {
    const constraints = {...ANDROID_DRIVER_CONSTRAINTS, customCap: {isString: true}} as const;
    class CustomDriver extends AndroidDriver<typeof constraints> {
      async reinstall() {
        await this.installAUT(this.opts);
      }
    }
    await assert.rejects(new CustomDriver().reinstall(), /'app' and 'appPackage' options are required/);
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
  it('runs every remaining step and resolves when earlier ones fail', async function () {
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
    driver._bidiServerLogListener = () => {};
    const off = sinon.stub().throws(new Error('BiDi listener failed'));
    const unwrap = sinon.stub(driver.log, 'unwrap').returns({off} as unknown as ReturnType<typeof driver.log.unwrap>);
    const warn = sinon.spy(driver.log, 'warn');
    try {
      await assert.doesNotReject(driver.deleteSession());
      assert.deepEqual(remove.args, [['/first'], ['/second']]);
      sinon.assert.calledOnce(stopLogcat);
      sinon.assert.calledWithMatch(warn, /WebSocket removal failed/);
      sinon.assert.calledWithMatch(warn, /logcat failed/);
      sinon.assert.calledOnceWithExactly(off, 'log', driver._bidiServerLogListener);
      sinon.assert.calledWithMatch(warn, /BiDi listener failed/);
      assert.equal(driver.sessionId, null);
    } finally {
      warn.restore();
      unwrap.restore();
    }
  });

  it('reports a base session failure and still clears the session id', async function () {
    const driver = new AndroidDriver();
    driver.sessionId = 'test-session';
    const baseError = new Error('base deletion failed');
    const baseDelete = sinon.stub(BaseDriver.prototype, 'deleteSession').rejects(baseError);
    try {
      await assert.rejects(driver.deleteSession('test-session'), (err) => err === baseError);
      sinon.assert.calledOnceWithExactly(baseDelete, 'test-session');
      assert.equal(driver.sessionId, null);
    } finally {
      baseDelete.restore();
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
