import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {ADB} from 'appium-adb';
import sinon from 'sinon';

import {SettingsApp} from '../../lib/client.js';
import {SMS_LIST_RECEIVER, SMS_LIST_RETRIEVAL_ACTION} from '../../lib/constants.js';

describe('getSmsList', function () {
  let sandbox: sinon.SinonSandbox;
  let client: SettingsApp;
  let broadcast: sinon.SinonStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    client = new SettingsApp({adb: new ADB()});
    broadcast = sandbox.stub(client, 'checkBroadcast').resolves('Broadcast completed: result=-1, data="{"items":[]}"');
  });
  afterEach(function () {
    sandbox.restore();
  });

  it('should request the list of messages', async function () {
    assert.deepStrictEqual(await client.getSmsList(), {items: []});
    sinon.assert.calledOnceWithExactly(
      broadcast,
      ['-n', SMS_LIST_RECEIVER, '-a', SMS_LIST_RETRIEVAL_ACTION],
      'list SMS',
    );
  });

  it('should pass the maximum number of messages', async function () {
    assert.deepStrictEqual(await client.getSmsList({max: 7}), {items: []});
    sinon.assert.calledOnceWithExactly(
      broadcast,
      ['-n', SMS_LIST_RECEIVER, '-a', SMS_LIST_RETRIEVAL_ACTION, '--es', 'max', '7'],
      'list SMS',
    );
  });

  it('should not pass the zero maximum', async function () {
    await client.getSmsList({max: 0});
    sinon.assert.calledOnceWithExactly(
      broadcast,
      ['-n', SMS_LIST_RECEIVER, '-a', SMS_LIST_RETRIEVAL_ACTION],
      'list SMS',
    );
  });
});
