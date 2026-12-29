import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {ADB} from 'appium-adb';
import sinon from 'sinon';

import {SettingsApp} from '../../lib/client.js';
import {MEDIA_SCAN_ACTION, MEDIA_SCAN_RECEIVER} from '../../lib/constants.js';

describe('scanMedia', function () {
  const sandbox = sinon.createSandbox();
  let client: SettingsApp;
  beforeEach(function () {
    client = new SettingsApp({adb: new ADB()});
  });
  afterEach(function () {
    sandbox.restore();
  });

  it('passes the path to the broadcast as is', async function () {
    const broadcast = sandbox.stub(client, 'checkBroadcast').resolves('');
    await client.scanMedia("/sdcard/O'Brien!.png");
    sinon.assert.calledOnceWithExactly(
      broadcast,
      ['-n', MEDIA_SCAN_RECEIVER, '-a', MEDIA_SCAN_ACTION, '--es', 'path', "/sdcard/O'Brien!.png"],
      'scan media',
    );
  });

  it('delivers the exact path through the device shell', {skip: process.platform === 'win32'}, async function () {
    sandbox.stub(client, 'requireRunning').resolves();
    // Stub below the quoting of ADB.shell, so the test sees the command line that the device gets
    const adbExec = sandbox.stub(client.adb, 'adbExec').resolves('Broadcast completed: result=-1');
    for (const destination of [
      '/sdcard/DCIM/Camera/photo.png',
      '/sdcard/two words.png',
      '/sdcard/O\'Brien! "$HOME" `printf unexpected`;\n[*].png',
    ]) {
      await client.scanMedia(destination);
      const [shell, ...command] = adbExec.lastCall.args[0] as string[];
      assert.equal(shell, 'shell');
      const output = execFileSync('/bin/sh', ['-c', `printf '%s\\0' ${command.join(' ')}`]);
      assert.deepStrictEqual(output.toString().split('\0').slice(0, -1), [
        'am',
        'broadcast',
        '-n',
        MEDIA_SCAN_RECEIVER,
        '-a',
        MEDIA_SCAN_ACTION,
        '--es',
        'path',
        destination,
      ]);
    }
  });
});
