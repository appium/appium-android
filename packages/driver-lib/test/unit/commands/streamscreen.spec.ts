import assert from 'node:assert/strict';
import * as childProcess from 'node:child_process';
import {EventEmitter} from 'node:events';
import * as http from 'node:http';
import * as net from 'node:net';
import {describe, it, beforeEach, afterEach} from 'node:test';
import type {TestContext} from 'node:test';

import * as support from '@appium/support';
import {ADB} from 'appium-adb';
import * as asyncbox from 'asyncbox';
import sinon from 'sinon';
import * as teenProcess from 'teen_process';

import type * as StreamScreenModule from '../../../lib/commands/streamscreen.js';
import {AndroidDriver} from '../../../lib/driver.js';

const STREAMSCREEN_PATH = '../../../lib/commands/streamscreen.js';

let importCounter = 0;
function importFresh(specifier: string) {
  return import(`${specifier}?mock=${importCounter++}`);
}

function stripDefault<T extends object>(mod: T): Record<string, unknown> {
  const {default: _default, ...rest} = mod as Record<string, unknown>;
  return rest;
}

const supportNamedExports = stripDefault(support);
const cpNamedExports = stripDefault(childProcess);
const httpNamedExports = stripDefault(http);
const netNamedExports = stripDefault(net);

interface FakeProcess extends EventEmitter {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: sinon.SinonStub;
}

interface FakeSubProcess extends EventEmitter {
  rep: string;
  isRunning: boolean;
  start: sinon.SinonStub;
  stop: sinon.SinonStub;
}

interface FakeSocket extends EventEmitter {
  pipe: sinon.SinonStub;
  destroy: sinon.SinonStub;
  end: sinon.SinonStub;
}

interface FakeServer extends EventEmitter {
  listening: boolean;
  listen: sinon.SinonStub;
  close: sinon.SinonStub;
}

function makeFakeDeviceProc(sandbox: sinon.SinonSandbox): FakeProcess {
  const proc = new EventEmitter() as FakeProcess;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  let alive = true;
  proc.kill = sandbox.stub().callsFake((sig?: number | string) => {
    if (sig === 0) {
      return alive;
    }
    alive = false;
    return true;
  });
  return proc;
}

function makeFakeGstreamer(sandbox: sinon.SinonSandbox): FakeSubProcess {
  const proc = new EventEmitter() as FakeSubProcess;
  proc.rep = 'gst-launch-1.0 ...';
  proc.isRunning = false;
  proc.start = sandbox.stub().callsFake(async () => {
    proc.isRunning = true;
  });
  proc.stop = sandbox.stub().callsFake(async () => {
    proc.isRunning = false;
  });
  return proc;
}

function makeFakeSocket(sandbox: sinon.SinonSandbox): FakeSocket {
  const socket = new EventEmitter() as FakeSocket;
  socket.pipe = sandbox.stub();
  socket.destroy = sandbox.stub();
  socket.end = sandbox.stub();
  return socket;
}

function makeFakeServer(sandbox: sinon.SinonSandbox, opts: {autoListen?: boolean} = {}): FakeServer {
  const server = new EventEmitter() as FakeServer;
  server.listening = false;
  server.listen = sandbox.stub().callsFake(() => {
    if (opts.autoListen !== false) {
      server.listening = true;
      queueMicrotask(() => server.emit('listening'));
    }
  });
  server.close = sandbox.stub().callsFake(() => {
    server.listening = false;
    server.emit('close');
  });
  return server;
}

function makeFakeRes(sandbox: sinon.SinonSandbox) {
  return {
    writeHead: sandbox.stub(),
    write: sandbox.stub(),
    end: sandbox.stub(),
  };
}

describe('screen streaming', function () {
  let driver: AndroidDriver;
  const sandbox = sinon.createSandbox();

  beforeEach(function () {
    driver = new AndroidDriver();
    driver.adb = new ADB();
    driver.adb.curDeviceId = 'emulator-5554';
    driver.adb.executable.path = '/usr/bin/adb';
    driver.adb.executable.defaultArgs = ['-s', 'emulator-5554'];
  });

  afterEach(function () {
    sandbox.restore();
  });

  async function setupStreamScreen(
    t: TestContext,
    opts: {
      checkPortStatus?: sinon.SinonStub;
      fsWhich?: sinon.SinonStub;
      teenExec?: sinon.SinonStub;
      spawn?: sinon.SinonStub;
      SubProcessCtor?: any;
      createConnection?: sinon.SinonStub;
      createServer?: sinon.SinonStub;
      waitForCondition?: sinon.SinonStub;
    } = {},
  ) {
    t.mock.module('@appium/support', {
      namedExports: {
        ...supportNamedExports,
        fs: opts.fsWhich ? {...support.fs, which: opts.fsWhich} : support.fs,
        net: opts.checkPortStatus ? {...support.net, checkPortStatus: opts.checkPortStatus} : support.net,
      },
    });
    t.mock.module('teen_process', {
      namedExports: {
        ...teenProcess,
        exec: opts.teenExec ?? sandbox.stub().resolves({stdout: '', stderr: '', code: 0}),
        SubProcess: opts.SubProcessCtor ?? teenProcess.SubProcess,
      },
    });
    t.mock.module('node:child_process', {
      namedExports: {
        ...cpNamedExports,
        spawn: opts.spawn ?? sandbox.stub(),
      },
    });
    if (opts.createConnection) {
      const netMod = {...netNamedExports, createConnection: opts.createConnection};
      t.mock.module('node:net', {defaultExport: netMod, namedExports: netMod});
    }
    if (opts.createServer) {
      const httpMod = {...httpNamedExports, createServer: opts.createServer};
      t.mock.module('node:http', {defaultExport: httpMod, namedExports: httpMod});
    }
    if (opts.waitForCondition) {
      t.mock.module('asyncbox', {
        namedExports: {
          ...asyncbox,
          waitForCondition: opts.waitForCondition,
        },
      });
    }
    return (await importFresh(STREAMSCREEN_PATH)) as typeof StreamScreenModule;
  }

  function stubValidRequirements(t: TestContext, overrides: Parameters<typeof setupStreamScreen>[1] = {}) {
    sandbox.stub(driver.adb, 'shell').callsFake(async (args) => {
      if (args[0] === 'which') {
        return '/system/bin/screenrecord\n';
      }
      if (args[0] === 'dumpsys') {
        return 'DisplayDeviceInfo{"Built-in Screen": uniqueId="local:0", 1080 x 1920, deviceWidth=1080, deviceHeight=1920, fps=60.0}';
      }
      return '';
    });
    const fsWhich = overrides.fsWhich ?? sandbox.stub().resolves('/usr/bin/gst');
    const teenExec =
      overrides.teenExec ??
      sandbox.stub().callsFake(async (_bin: string, [plugin]: string[]) => {
        const modules: Record<string, string> = {
          avdec_h264: 'Plugin Details: Name gst-libav',
          h264parse: 'Plugin Details: Name gst-plugins-bad',
          jpegenc: 'Plugin Details: Name gst-plugins-good',
          tcpserversink: 'Plugin Details: Name gst-plugins-base',
          multipartmux: 'Plugin Details: Name gst-plugins-good',
        };
        return {stdout: modules[plugin] ?? '', stderr: '', code: 0};
      });
    return setupStreamScreen(t, {fsWhich, teenExec, ...overrides});
  }

  describe('mobileStartScreenStreaming', function () {
    it('rejects when adb_screen_streaming insecure feature is not enabled', async function () {
      await assert.rejects(driver.mobileStartScreenStreaming(), /Potentially insecure feature 'adb_screen_streaming'/);
    });

    it('returns early when streaming is already active', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      driver._screenStreamingProps = {} as any;
      const shellStub = sandbox.stub(driver.adb, 'shell');
      const {mobileStartScreenStreaming} = await setupStreamScreen(t);

      await mobileStartScreenStreaming.call(driver);

      assert.strictEqual(shellStub.called, false);
    });

    it('rejects when screenrecord is missing on the device', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      sandbox.stub(driver.adb, 'shell').withArgs(['which', 'screenrecord']).resolves('  \n');
      const {mobileStartScreenStreaming} = await setupStreamScreen(t);

      await assert.rejects(
        mobileStartScreenStreaming.call(driver),
        /'screenrecord' binary is not available on the device/,
      );
    });

    it('rejects when GStreamer binaries are not in PATH', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const fsWhich = sandbox.stub().rejects(new Error('not found'));

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {fsWhich});

      await assert.rejects(mobileStartScreenStreaming.call(driver), /is not available in the PATH on the host system/);
    });

    it('rejects when a required GStreamer plugin is missing', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const teenExec = sandbox.stub().resolves({stdout: 'Plugin Details: other', stderr: '', code: 0});

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {teenExec});

      await assert.rejects(mobileStartScreenStreaming.call(driver), /The required GStreamer plugin/);
    });

    it('returns early if the MJPEG port is already open', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const checkPortStatus = sandbox.stub();
      checkPortStatus.withArgs(8093, {host: '127.0.0.1'}).resolves('open');
      const spawnStub = sandbox.stub();

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {checkPortStatus, spawn: spawnStub});

      await mobileStartScreenStreaming.call(driver);

      assert.strictEqual(spawnStub.called, false);
      assert.strictEqual(driver._screenStreamingProps, undefined);
    });

    it('rejects if the internal TCP port is already busy', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const checkPortStatus = sandbox.stub();
      checkPortStatus.withArgs(8093, {host: '127.0.0.1'}).resolves('closed');
      checkPortStatus.withArgs(8094, {host: '127.0.0.1'}).resolves('open');

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {checkPortStatus});

      await assert.rejects(mobileStartScreenStreaming.call(driver), /port #8094 at 127\.0\.0\.1 is busy/);
    });

    it('rejects when dumpsys display output lacks device geometry', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const checkPortStatus = sandbox.stub().resolves('closed');

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {checkPortStatus});
      (driver.adb.shell as sinon.SinonStub).callsFake(async (args) => {
        if (args[0] === 'which') {
          return '/system/bin/screenrecord';
        }
        return 'DisplayDeviceInfo{deviceWidth=1080}';
      });

      await assert.rejects(mobileStartScreenStreaming.call(driver), /Cannot parse the device height/);
    });

    it('starts streaming, constructs pipeline options, and routes MJPEG HTTP requests', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const deviceProc = makeFakeDeviceProc(sandbox);
      const gstProc = makeFakeGstreamer(sandbox);
      const socket = makeFakeSocket(sandbox);
      const server = makeFakeServer(sandbox);
      let requestHandler: ((req: any, res: any) => void) | undefined;
      let gstStarted = false;
      let gstArgs: string[] = [];

      const checkPortStatus = sandbox.stub().callsFake(async (port: number) => {
        if (port === 9001 && gstStarted) {
          return 'open';
        }
        return 'closed';
      });
      const spawnStub = sandbox.stub().callsFake(() => {
        queueMicrotask(() => {
          deviceProc.stdout.emit('data', Buffer.from('h264'));
          deviceProc.stderr.emit('data', Buffer.from('warning\n'));
        });
        return deviceProc;
      });
      const SubProcessCtor = sandbox.stub().callsFake(function (_bin: string, args: string[]) {
        gstArgs = args;
        const origStart = gstProc.start;
        gstProc.start = sandbox.stub().callsFake(async () => {
          await origStart();
          gstStarted = true;
        });
        return gstProc;
      });
      const createConnection = sandbox.stub().callsFake((_port: number, _host: string, onConnect: () => void) => {
        queueMicrotask(onConnect);
        return socket;
      });
      const createServer = sandbox.stub().callsFake((handler: any) => {
        requestHandler = handler;
        return server;
      });
      const waitForCondition = sandbox.stub().callsFake(async (cond: () => any) => {
        for (let i = 0; i < 5; i++) {
          if (await cond()) {
            return;
          }
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        throw new Error('Condition unmet');
      });

      const infoSpy = sandbox.spy(driver.log, 'info');

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {
        checkPortStatus,
        spawn: spawnStub,
        SubProcessCtor,
        createConnection,
        createServer,
        waitForCondition,
      });

      await mobileStartScreenStreaming.call(
        driver,
        720,
        1280,
        2000000,
        '0.0.0.0',
        9000,
        '/stream',
        9001,
        80,
        true,
        false,
      );

      assert.strictEqual(spawnStub.callCount, 1);
      assert.strictEqual(spawnStub.firstCall.args[0], '/usr/bin/adb');
      const adbArgs = spawnStub.firstCall.args[1] as string[];
      assert.ok(adbArgs.some((arg) => arg.includes('--size=720x1280') && arg.includes('--bit-rate=2000000')));
      assert.ok(gstArgs.some((arg) => arg.includes('width=1280,height=1280,framerate=60/1')));
      assert.ok(gstArgs.includes('quality=80'));
      assert.ok(gstArgs.includes('port=9001'));
      assert.strictEqual(server.listen.calledOnceWithExactly(9000, '0.0.0.0'), true);
      assert.strictEqual(driver._screenStreamingProps?.mjpegServer, server);
      assert.strictEqual(driver._screenStreamingProps?.mjpegSocket, socket);
      assert.strictEqual(gstProc.listenerCount('output'), 0);

      assert.ok(requestHandler);
      const mismatchRes = makeFakeRes(sandbox);
      requestHandler({url: '/other', headers: {}, socket: {remoteAddress: '127.0.0.1'}}, mismatchRes);
      assert.strictEqual(mismatchRes.writeHead.firstCall.args[0], 404);
      assert.strictEqual(mismatchRes.end.calledOnce, true);

      const badUrlRes = makeFakeRes(sandbox);
      requestHandler({url: 'http://[::1', headers: {'x-forwarded-for': '10.0.0.2'}, socket: {}}, badUrlRes);
      assert.strictEqual(badUrlRes.writeHead.firstCall.args[0], 404);
      assert.match(badUrlRes.write.firstCall.args[0], /'\/' did not match/);

      const okRes = makeFakeRes(sandbox);
      requestHandler({url: '/stream?foo=1', headers: {'user-agent': 'test'}, socket: {}}, okRes);
      assert.strictEqual(okRes.writeHead.firstCall.args[0], 200);
      assert.strictEqual(socket.pipe.calledOnceWithExactly(okRes), true);

      const connRes = makeFakeRes(sandbox);
      requestHandler({url: '/stream', headers: {}, socket: {}, connection: {remoteAddress: '10.0.0.3'}}, connRes);
      assert.strictEqual(connRes.writeHead.firstCall.args[0], 200);
      assert.strictEqual(infoSpy.calledWithMatch(/from 10\.0\.0\.3/), true);

      const connSockRes = makeFakeRes(sandbox);
      requestHandler(
        {url: '/stream', headers: {}, socket: {}, connection: {socket: {remoteAddress: '10.0.0.4'}}},
        connSockRes,
      );
      assert.strictEqual(connSockRes.writeHead.firstCall.args[0], 200);
      assert.strictEqual(infoSpy.calledWithMatch(/from 10\.0\.0\.4/), true);
    });

    it('rejects and removes listeners when the device streaming process fails to start', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const deviceProc = makeFakeDeviceProc(sandbox);
      const checkPortStatus = sandbox.stub().resolves('closed');
      const spawnStub = sandbox.stub().returns(deviceProc);
      const waitForCondition = sandbox.stub().callsFake(async () => {
        deviceProc.stderr.emit('data', Buffer.from('   '));
        throw new Error('Condition unmet after 5000ms');
      });

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {
        checkPortStatus,
        spawn: spawnStub,
        waitForCondition,
      });

      await assert.rejects(mobileStartScreenStreaming.call(driver), /Cannot start the screen streaming process/);
      assert.strictEqual(deviceProc.stdout.listenerCount('data'), 0);
      assert.strictEqual(deviceProc.stderr.listenerCount('data'), 0);
      assert.strictEqual(driver._screenStreamingProps, undefined);
    });

    it('retains GStreamer output listener when logPipelineDetails is true and retries TCP port polling', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const deviceProc = makeFakeDeviceProc(sandbox);
      const gstProc = makeFakeGstreamer(sandbox);
      const socket = makeFakeSocket(sandbox);
      const server = makeFakeServer(sandbox);
      let requestHandler: ((req: any, res: any) => void) | undefined;
      let gstStarted = false;
      let gstPolls = 0;
      const debugSpy = sandbox.spy(driver.log, 'debug');

      const checkPortStatus = sandbox.stub().callsFake(async (port: number) => {
        if (port === 8094 && gstStarted) {
          gstPolls++;
          if (gstPolls === 1) {
            throw new Error('port probe transient error');
          }
          return 'open';
        }
        return 'closed';
      });
      const spawnStub = sandbox.stub().callsFake(() => {
        queueMicrotask(() => {
          deviceProc.stdout.emit('data', Buffer.from('h264'));
        });
        return deviceProc;
      });
      const SubProcessCtor = sandbox.stub().callsFake(function () {
        const origStart = gstProc.start;
        gstProc.start = sandbox.stub().callsFake(async () => {
          await origStart();
          gstStarted = true;
          gstProc.emit('output', 'gst frame\n', '');
        });
        return gstProc;
      });
      const createConnection = sandbox.stub().callsFake((_port: number, _host: string, onConnect: () => void) => {
        queueMicrotask(onConnect);
        return socket;
      });
      const createServer = sandbox.stub().callsFake((handler: any) => {
        requestHandler = handler;
        return server;
      });
      const waitForCondition = sandbox.stub().callsFake(async (cond: () => any) => {
        for (let i = 0; i < 5; i++) {
          if (await cond()) {
            return;
          }
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        throw new Error('Condition unmet');
      });

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {
        checkPortStatus,
        spawn: spawnStub,
        SubProcessCtor,
        createConnection,
        createServer,
        waitForCondition,
      });

      await mobileStartScreenStreaming.call(
        driver,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        true,
      );

      assert.strictEqual(gstProc.listenerCount('output'), 1);
      deviceProc.emit('exit', 0, null);
      gstProc.emit('exit', 0, null);
      assert.strictEqual(debugSpy.calledWithMatch(/Device streaming process exited/), true);
      assert.strictEqual(debugSpy.calledWithMatch(/Pipeline streaming process exited/), true);

      assert.ok(requestHandler);
      const rootRes = makeFakeRes(sandbox);
      requestHandler({headers: {}, socket: {}}, rootRes);
      assert.strictEqual(rootRes.writeHead.firstCall.args[0], 200);
      assert.strictEqual(socket.pipe.calledOnceWithExactly(rootRes), true);
    });

    it('kills device streaming process if GStreamer pipeline initialization fails', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const deviceProc = makeFakeDeviceProc(sandbox);
      const gstProc = makeFakeGstreamer(sandbox);
      gstProc.start = sandbox.stub().rejects(new Error('gst failed'));
      const checkPortStatus = sandbox.stub().resolves('closed');
      const spawnStub = sandbox.stub().returns(deviceProc);
      const SubProcessCtor = sandbox.stub().returns(gstProc);
      let firstWait = true;
      const waitForCondition = sandbox.stub().callsFake(async () => {
        if (firstWait) {
          firstWait = false;
          deviceProc.stdout.emit('data', Buffer.from('h264'));
        }
      });

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {
        checkPortStatus,
        spawn: spawnStub,
        SubProcessCtor,
        waitForCondition,
      });

      await assert.rejects(mobileStartScreenStreaming.call(driver), /Cannot start the screen streaming pipeline/);
      assert.strictEqual(deviceProc.kill.calledWithExactly(), true);
      assert.strictEqual(driver._screenStreamingProps, undefined);
    });

    it('cleans up processes, socket, and server if the MJPEG server emits an error', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const deviceProc = makeFakeDeviceProc(sandbox);
      const gstProc = makeFakeGstreamer(sandbox);
      const socket = makeFakeSocket(sandbox);
      const server = makeFakeServer(sandbox, {autoListen: false});
      server.listen = sandbox.stub().callsFake(() => {
        server.listening = true;
        queueMicrotask(() => server.emit('error', new Error('EADDRINUSE')));
      });

      let gstStarted = false;
      const checkPortStatus = sandbox.stub().callsFake(async (port: number) => {
        if (port === 8094 && gstStarted) {
          return 'open';
        }
        return 'closed';
      });
      const spawnStub = sandbox.stub().returns(deviceProc);
      const SubProcessCtor = sandbox.stub().callsFake(function () {
        const origStart = gstProc.start;
        gstProc.start = sandbox.stub().callsFake(async () => {
          await origStart();
          gstStarted = true;
        });
        return gstProc;
      });
      const createConnection = sandbox.stub().callsFake((_port: number, _host: string, onConnect: () => void) => {
        queueMicrotask(onConnect);
        return socket;
      });
      const createServer = sandbox.stub().returns(server);
      const waitForCondition = sandbox.stub().callsFake(async (cond: () => any) => {
        if (!gstStarted) {
          deviceProc.stdout.emit('data', Buffer.from('h264'));
        }
        await cond();
      });

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {
        checkPortStatus,
        spawn: spawnStub,
        SubProcessCtor,
        createConnection,
        createServer,
        waitForCondition,
      });

      await assert.rejects(mobileStartScreenStreaming.call(driver), /EADDRINUSE/);
      assert.strictEqual(deviceProc.kill.calledWithExactly(), true);
      assert.strictEqual(gstProc.stop.calledOnce, true);
      assert.strictEqual(socket.destroy.calledOnce, true);
      assert.strictEqual(server.close.calledOnce, true);
      assert.strictEqual(driver._screenStreamingProps, undefined);
    });

    it('cleans up resources if connecting to the streaming server times out', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const deviceProc = makeFakeDeviceProc(sandbox);
      const gstProc = makeFakeGstreamer(sandbox);
      const socket = makeFakeSocket(sandbox);
      let gstStarted = false;

      const checkPortStatus = sandbox.stub().callsFake(async (port: number) => {
        if (port === 8094 && gstStarted) {
          return 'open';
        }
        return 'closed';
      });
      const spawnStub = sandbox.stub().returns(deviceProc);
      const SubProcessCtor = sandbox.stub().callsFake(function () {
        const origStart = gstProc.start;
        gstProc.start = sandbox.stub().callsFake(async () => {
          await origStart();
          gstStarted = true;
        });
        return gstProc;
      });
      const createConnection = sandbox.stub().returns(socket);
      const waitForCondition = sandbox.stub().callsFake(async (cond: () => any) => {
        if (!gstStarted) {
          deviceProc.stdout.emit('data', Buffer.from('h264'));
        }
        await cond();
      });

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {
        checkPortStatus,
        spawn: spawnStub,
        SubProcessCtor,
        createConnection,
        waitForCondition,
      });

      const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      const promise = mobileStartScreenStreaming.call(driver);
      const rejection = assert.rejects(promise, /Cannot connect to the streaming server within 5000ms/);
      await clock.tickAsync(5000);
      await rejection;

      assert.strictEqual(deviceProc.kill.calledWithExactly(), true);
      assert.strictEqual(gstProc.stop.calledOnce, true);
      assert.strictEqual(socket.destroy.calledOnce, true);
      assert.strictEqual(driver._screenStreamingProps, undefined);
    });

    it('cleans up resources if the MJPEG socket emits an error during startup', async function (t) {
      driver.allowInsecure = ['*:adb_screen_streaming'];
      const deviceProc = makeFakeDeviceProc(sandbox);
      const gstProc = makeFakeGstreamer(sandbox);
      const socket = makeFakeSocket(sandbox);
      let gstStarted = false;

      const checkPortStatus = sandbox.stub().callsFake(async (port: number) => {
        if (port === 8094 && gstStarted) {
          return 'open';
        }
        return 'closed';
      });
      const spawnStub = sandbox.stub().returns(deviceProc);
      const SubProcessCtor = sandbox.stub().callsFake(function () {
        const origStart = gstProc.start;
        gstProc.start = sandbox.stub().callsFake(async () => {
          await origStart();
          gstStarted = true;
        });
        return gstProc;
      });
      const createConnection = sandbox.stub().callsFake(() => {
        queueMicrotask(() => socket.emit('error', new Error('ECONNREFUSED')));
        return socket;
      });
      const waitForCondition = sandbox.stub().callsFake(async (cond: () => any) => {
        if (!gstStarted) {
          deviceProc.stdout.emit('data', Buffer.from('h264'));
        }
        await cond();
      });

      const {mobileStartScreenStreaming} = await stubValidRequirements(t, {
        checkPortStatus,
        spawn: spawnStub,
        SubProcessCtor,
        createConnection,
        waitForCondition,
      });

      await assert.rejects(mobileStartScreenStreaming.call(driver), /ECONNREFUSED/);
      assert.strictEqual(deviceProc.kill.calledWithExactly(), true);
      assert.strictEqual(gstProc.stop.calledOnce, true);
      assert.strictEqual(socket.destroy.calledOnce, true);
      assert.strictEqual(driver._screenStreamingProps, undefined);
    });
  });

  describe('mobileStopScreenStreaming', function () {
    it('returns cleanly when no streaming session is active', async function () {
      const debugSpy = sandbox.spy(driver.log, 'debug');
      driver._screenStreamingProps = undefined;
      await driver.mobileStopScreenStreaming();
      assert.strictEqual(driver._screenStreamingProps, undefined);
      assert.strictEqual(debugSpy.calledWithMatch(/Screen streaming is not running/), false);

      driver._screenStreamingProps = null as any;
      await driver.mobileStopScreenStreaming();
      assert.strictEqual(driver._screenStreamingProps, null);
      assert.strictEqual(debugSpy.calledWithMatch(/Screen streaming is not running/), true);
    });

    it('gracefully terminates socket, HTTP server, device proc, and GStreamer pipeline', async function () {
      const deviceProc = makeFakeDeviceProc(sandbox);
      const gstProc = makeFakeGstreamer(sandbox);
      gstProc.isRunning = true;
      const socket = makeFakeSocket(sandbox);
      const server = makeFakeServer(sandbox);
      server.listening = true;
      driver._screenStreamingProps = {
        deviceStreamingProc: deviceProc as any,
        gstreamerPipeline: gstProc as any,
        mjpegSocket: socket as any,
        mjpegServer: server as any,
      };

      await driver.mobileStopScreenStreaming();

      assert.strictEqual(socket.end.calledOnce, true);
      assert.strictEqual(server.close.calledOnce, true);
      assert.strictEqual(deviceProc.kill.calledWithExactly('SIGINT'), true);
      assert.strictEqual(gstProc.stop.calledOnceWithExactly('SIGINT'), true);
      assert.strictEqual(driver._screenStreamingProps, undefined);
    });

    it('escalates to SIGKILL if SIGINT stop fails and clears props in finally', async function () {
      const deviceProc = makeFakeDeviceProc(sandbox);
      const gstProc = makeFakeGstreamer(sandbox);
      gstProc.isRunning = true;
      gstProc.stop = sandbox.stub();
      gstProc.stop.withArgs('SIGINT').rejects(new Error('sigint timed out'));
      gstProc.stop.withArgs('SIGKILL').rejects(new Error('sigkill failed'));
      const socket = makeFakeSocket(sandbox);
      const server = makeFakeServer(sandbox);
      driver._screenStreamingProps = {
        deviceStreamingProc: deviceProc as any,
        gstreamerPipeline: gstProc as any,
        mjpegSocket: socket as any,
        mjpegServer: server as any,
      };

      await driver.mobileStopScreenStreaming();

      assert.strictEqual(gstProc.stop.calledWithExactly('SIGINT'), true);
      assert.strictEqual(gstProc.stop.calledWithExactly('SIGKILL'), true);
      assert.strictEqual(server.close.called, false);
      assert.strictEqual(driver._screenStreamingProps, undefined);
    });
  });
});
