import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {afterEach, beforeEach, describe, it} from 'node:test';
import {promisify} from 'node:util';

import sinon from 'sinon';

import {ADB} from '../../lib/adb.js';
import {log} from '../../lib/logger.js';

const exec = promisify(execFile);

describe('shell quoteArgs option', () => {
  let adb: ADB;
  let sandbox: sinon.SinonSandbox;
  beforeEach(() => {
    adb = new ADB();
    sandbox = sinon.createSandbox();
  });
  afterEach(() => sandbox.restore());

  it('forwards execution options and preserves full output', async () => {
    const result = {stdout: 'output', stderr: 'warning'};
    const adbExec = sandbox.stub(adb, 'adbExec').resolves(result as any);
    const options = {outputFormat: 'full' as const, timeout: 1234, exclusive: true};
    assert.equal(await adb.shell(['printf', 'hello'], {...options, quoteArgs: true}), result);
    assert.deepEqual(adbExec.firstCall.args, [['shell', 'printf', 'hello'], options]);
  });

  it('preserves raw arrays and strings with quoteArgs=false', async () => {
    const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
    const options = {quoteArgs: false};
    const args = ['printf', '$HOME', '|', 'cat'];
    await adb.shell(args, options);
    assert.deepEqual(adbExec.lastCall.args[0], ['shell', ...args]);
    await adb.shell('printf "$HOME" | cat', options);
    assert.deepEqual(adbExec.lastCall.args[0], ['shell', 'printf "$HOME" | cat']);
    await adb.shellChunks(() => [...args], ['value'], options);
    assert.deepEqual(adbExec.lastCall.args[0], ['shell', ...args, ';']);
  });

  it('quotes arrays by default', {skip: process.platform === 'win32'}, async () => {
    const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
    const args = ['printf', '$HOME', '|', 'x;touch /tmp/injected', `O'Brien`, ''];
    await adb.shell(args);
    const command = (adbExec.firstCall.args[0] as string[]).slice(1).join(' ');
    const {stdout} = await exec('/bin/sh', ['-c', `set -- ${command}; printf '%s\\0' "$@"`]);
    assert.deepEqual(stdout.split('\0').slice(0, -1), args);
    assert.deepEqual(adbExec.firstCall.args[1], undefined);
  });

  it('quotes shellChunks values once by default', {skip: process.platform === 'win32'}, async () => {
    const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
    const value = `a b;touch /tmp/injected'`;
    await adb.shellChunks((v) => ['printf', v], [value]);
    assert.equal(adbExec.callCount, 1);
    const command = (adbExec.firstCall.args[0] as string[]).slice(1).join(' ');
    // The trailing separator stays unquoted, so the command ends the `set` statement
    const {stdout} = await exec('/bin/sh', ['-c', `set -- ${command} printf '%s\\0' "$@"`]);
    assert.deepEqual(stdout.split('\0').slice(0, -1), ['printf', value]);
  });

  describe('string commands with whitespace', () => {
    let warn: sinon.SinonStub;
    beforeEach(() => {
      warn = sandbox.stub(log, 'warn');
      sandbox.stub(adb, 'adbExec').resolves('');
    });

    it('warns without changing the single-literal-argument behaviour when quoteArgs is not set', async () => {
      const adbExec = adb.adbExec as sinon.SinonStub;
      await adb.shell('ls /sdcard');
      assert.equal(warn.callCount, 1);
      assert.match(String(warn.firstCall.args[0]), /ONE literal argument.*quoteArgs: false/s);
      assert.deepEqual(adbExec.firstCall.args[0], ['shell', `'ls /sdcard'`]);
    });

    it('warns for shell syntax without whitespace', async () => {
      for (const cmd of ['ls;id', 'dumpsys>/sdcard/x', 'ls|cat', '$(id)']) {
        await adb.shell(cmd);
      }
      assert.equal(warn.callCount, 4);
    });

    it('warns on every occurrence', async () => {
      await adb.shell('ls /sdcard');
      await adb.shell('ls /sdcard');
      assert.equal(warn.callCount, 2);
    });

    it('does not warn for single-token strings, arrays or an explicit quoteArgs', async () => {
      await adb.shell('getprop');
      await adb.shell(['ls', '/sd card']);
      await adb.shell('ls /sdcard', {quoteArgs: true});
      await adb.shell('ls /sdcard | cat', {quoteArgs: false});
      await adb.shell('ls /sdcard', {timeout: 100, quoteArgs: false});
      assert.equal(warn.callCount, 0);
    });

    it('does not log the command in the warning', async () => {
      await adb.shell('input text SENTINEL_SECRET');
      await adb.shell('locksettings set-pin 123456');
      assert.equal(warn.callCount, 2);
      for (const call of warn.getCalls()) {
        assert.ok(!/SENTINEL_SECRET|123456|input text/.test(String(call.args[0])));
      }
    });
  });

  it('treats a string as one literal argument when enabled', {skip: process.platform === 'win32'}, async () => {
    const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
    const value = 'command with spaces;$HOME';
    const options = Object.freeze({quoteArgs: true, timeout: 123});
    await adb.shell(value, options);
    const command = (adbExec.firstCall.args[0] as string[]).slice(1).join(' ');
    const {stdout} = await exec('/bin/sh', ['-c', `set -- ${command}; printf '%s\\0' "$@"`]);
    assert.deepEqual(stdout.split('\0').slice(0, -1), [value]);
    assert.deepEqual(adbExec.firstCall.args[1], {timeout: 123});
    assert.deepEqual(options, {quoteArgs: true, timeout: 123});
  });

  it('propagates execution errors', async () => {
    const error = new Error('command failed');
    sandbox.stub(adb, 'adbExec').rejects(error);
    await assert.rejects(adb.shell(['false'], {quoteArgs: true}), (actual) => actual === error);
  });

  it('does not modify caller-owned argument arrays', async () => {
    sandbox.stub(adb, 'adbExec').resolves('');
    const args = ['printf', 'a b', ';'];
    Object.freeze(args);
    await adb.shell(args, {quoteArgs: true});
    // The batch transformer may reuse its array; separator insertion must not mutate it.
    const batch = ['printf', 'a b', ';'];
    await adb.shellChunks(() => batch, ['first', 'second'], {quoteArgs: true});
    assert.deepEqual(batch, ['printf', 'a b', ';']);
  });

  it('retains raw shell syntax when quoteArgs is false', async () => {
    const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
    const command = 'printf hello | cat > /dev/null';
    await adb.shell(command, {quoteArgs: false});
    assert.deepEqual(adbExec.firstCall.args[0], ['shell', command]);
    await adb.shellChunks(() => ['printf', 'hello', ';'], ['value'], {quoteArgs: false});
    assert.deepEqual(adbExec.secondCall.args[0], ['shell', 'printf', 'hello', ';']);
  });

  it('never runs an empty chunk when the first command exceeds the buffer length', async () => {
    const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
    const long = 'a'.repeat(1200);
    await adb.shellChunks((v) => ['pm', 'grant', v], [long, 'b']);
    assert.ok(adbExec.callCount >= 1);
    for (const call of adbExec.getCalls()) {
      assert.ok(call.args[0].length > 1, `unexpected bare 'adb shell': ${JSON.stringify(call.args[0])}`);
    }
  });

  it('rejects an invalid batch transformer before executing', async () => {
    const shell = sandbox.stub(adb, 'adbExec');
    await assert.rejects(
      adb.shellChunks(() => null as any, ['value'], {quoteArgs: true}),
      /must result in an array/,
    );
    assert.equal(shell.called, false);
  });

  it('quotes empty strings and operators exactly once', {skip: process.platform === 'win32'}, async () => {
    const shell = sandbox.stub(adb, 'adbExec').resolves('');
    const args = ['printf', '', ';', '|', '>', '*', `O'Brien`, '$HOME', '`printf changed`', 'a\nb'];
    await adb.shell(args, {quoteArgs: true});
    const command = (shell.firstCall.args[0] as string[]).slice(1).join(' ');
    const {stdout} = await exec('/bin/sh', ['-c', `set -- ${command}; printf '%s\\0' "$@"`]);
    assert.deepEqual(stdout.split('\0').slice(0, -1), args);
  });

  it('preserves literal arguments through privileged execution', {skip: process.platform === 'win32'}, async () => {
    sandbox.stub(adb, 'isRoot').resolves(false);
    const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
    const args = ['printf', `O'Brien $HOME;`, ''];
    await adb.shell(args, {privileged: true, quoteArgs: true});
    const command = (adbExec.firstCall.args[0] as string[]).slice(1).join(' ');
    // The device shell parses the line once and `su` executes the resulting arguments as they are
    const {stdout} = await exec('/bin/sh', ['-c', `set -- ${command}; printf '%s\\0' "$@"`]);
    assert.deepEqual(stdout.split('\0').slice(0, -1), ['su', 'root', ...args]);
  });

  it(
    'runs a raw privileged expression through sh -c when adbd is not root',
    {skip: process.platform === 'win32'},
    async () => {
      sandbox.stub(adb, 'isRoot').resolves(false);
      const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
      const expr = `printf 'a b' | cat > /dev/null`;
      await adb.shell([expr], {privileged: true, quoteArgs: false});
      const command = (adbExec.firstCall.args[0] as string[]).slice(1).join(' ');
      const {stdout} = await exec('/bin/sh', ['-c', `set -- ${command}; printf '%s\\0' "$@"`]);
      assert.deepEqual(stdout.split('\0').slice(0, -1), ['su', 'root', 'sh', '-c', expr]);
    },
  );

  it('quotes privileged arguments once by default', {skip: process.platform === 'win32'}, async () => {
    sandbox.stub(adb, 'isRoot').resolves(false);
    const adbExec = sandbox.stub(adb, 'adbExec').resolves('');
    const args = ['setprop', 'some.prop', `a b;touch /x '$HOME'`];
    await adb.shell(args, {privileged: true});
    const command = (adbExec.firstCall.args[0] as string[]).slice(1).join(' ');
    const {stdout} = await exec('/bin/sh', ['-c', `set -- ${command}; printf '%s\\0' "$@"`]);
    assert.deepEqual(stdout.split('\0').slice(0, -1), ['su', 'root', ...args]);
  });

  it(
    'splits batches after quoting and preserves a literal trailing semicolon',
    {skip: process.platform === 'win32'},
    async () => {
      const shell = sandbox.stub(adb, 'adbExec').resolves('');
      const values = Array.from({length: 6}, (_, i) => `${i}${' '.repeat(180)}`);
      await adb.shellChunks((value) => ['capture', value, ';'], values, {quoteArgs: true});
      assert.ok(shell.callCount > 1);
      const actual: string[] = [];
      for (const call of shell.getCalls()) {
        const command = (call.args[0] as string[]).slice(1).join(' ');
        assert.ok(command.length < 1000);
        const {stdout} = await exec('/bin/sh', ['-c', `capture() { printf '%s\\0' "$@"; }; ${command}`]);
        actual.push(...stdout.split('\0').slice(0, -1));
      }
      assert.deepEqual(
        actual,
        values.flatMap((value) => [value, ';']),
      );
    },
  );
});

describe('shell argument handling of helpers', () => {
  let adb: ADB;
  let sandbox: sinon.SinonSandbox;
  beforeEach(() => {
    adb = new ADB();
    sandbox = sinon.createSandbox();
  });
  afterEach(() => sandbox.restore());

  it('mkdir passes the path as one argument', async () => {
    const shell = sandbox.stub(adb, 'shell').resolves('');
    await adb.mkdir(`/sdcard/it's; here`);
    assert.deepEqual(shell.firstCall.args, [['mkdir', '-p', '--', `/sdcard/it's; here`]]);
  });

  it(
    'fileExists passes the path as a positional parameter of a constant script',
    {skip: process.platform === 'win32'},
    async () => {
      const shell = sandbox.stub(adb, 'shell').resolves('__PASS__');
      const path = `/sdcard/'; touch /tmp/injected; '`;
      assert.equal(await adb.fileExists(path), true);
      const [cmd] = shell.firstCall.args as [string[]];
      assert.deepEqual(cmd.slice(0, 3), ['sh', '-c', '[ -e "$1" ] && echo __PASS__']);
      assert.ok(!cmd[2].includes('touch'));
      assert.deepEqual(cmd.slice(3), ['sh', path]);
    },
  );

  it('screenrecord quotes the options for the device shell', {skip: process.platform === 'win32'}, async () => {
    const proc = adb.screenrecord('/sdcard/a b.mp4', {
      videoSize: '1280x720;touch /tmp/injected',
      bitRate: '4000000 $(id)',
      timeLimit: '5; id',
    });
    const procArgs = (proc as unknown as {args: string[]}).args;
    const [, ...deviceArgs] = procArgs.slice(procArgs.indexOf('shell'));
    const {stdout} = await exec('/bin/sh', ['-c', `set -- ${deviceArgs.join(' ')}; printf '%s\\0' "$@"`]);
    assert.deepEqual(stdout.split('\0').slice(0, -1), [
      'screenrecord',
      '--size',
      '1280x720;touch /tmp/injected',
      '--time-limit',
      '5; id',
      '--bit-rate',
      '4000000 $(id)',
      '/sdcard/a b.mp4',
    ]);
  });
});
