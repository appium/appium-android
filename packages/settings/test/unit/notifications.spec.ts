import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {ADB} from 'appium-adb';
import sinon from 'sinon';

import {SettingsApp} from '../../lib/client.js';
import {NOTIFICATIONS_RETRIEVAL_ACTION, SETTING_NOTIFICATIONS_LISTENER_SERVICE} from '../../lib/constants.js';

describe('notifications', function () {
  let sandbox: sinon.SinonSandbox;
  let adb: ADB;
  let client: SettingsApp;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    adb = new ADB();
    client = new SettingsApp({adb});
  });
  afterEach(function () {
    sandbox.restore();
  });

  describe('getNotifications', function () {
    it('should parse the notifications from the broadcast output', async function () {
      const notification = {
        packageName: 'io.appium.settings',
        id: 1,
        tag: null,
        postTime: 1576853518850,
        isRemoved: false,
      };
      const json = JSON.stringify({statusBarNotifications: [notification]});
      const output = `Broadcasting: Intent { act=${NOTIFICATIONS_RETRIEVAL_ACTION} }
Broadcast completed: result=-1, data="${json}"`;
      const broadcast = sandbox.stub(client, 'checkBroadcast').resolves(output);
      assert.deepStrictEqual(await client.getNotifications(), {statusBarNotifications: [notification]});
      sinon.assert.calledOnceWithExactly(broadcast, ['-a', NOTIFICATIONS_RETRIEVAL_ACTION], 'retrieve notifications');
    });

    it('should fail if the helper has no notification access', async function () {
      // NotificationsReceiver reports success with a plain-text message instead of JSON
      const message =
        'Appium Settings helper has no access to the system notifications. ' +
        "The access must be granted manually via 'Notification access' page in device Settings.";
      const output = `Broadcasting: Intent { act=${NOTIFICATIONS_RETRIEVAL_ACTION} flg=0x400000 }
Broadcast completed: result=-1, data="${message}"`;
      sandbox.stub(client, 'checkBroadcast').resolves(output);
      await assert.rejects(client.getNotifications(), /Cannot parse notifications from the resulting data string/);
    });
  });

  describe('adjustNotificationsPermissions', function () {
    it('should allow the notification listener on API 29 and above', async function () {
      sandbox.stub(adb, 'getApiLevel').resolves(29);
      const shell = sandbox.stub(adb, 'shell').resolves('');
      assert.strictEqual(await client.adjustNotificationsPermissions(), true);
      assert.deepStrictEqual(shell.args, [
        [['cmd', 'notification', 'allow_listener', SETTING_NOTIFICATIONS_LISTENER_SERVICE]],
      ]);
    });

    it('should do nothing below API 29', async function () {
      sandbox.stub(adb, 'getApiLevel').resolves(28);
      const shell = sandbox.stub(adb, 'shell').resolves('');
      assert.strictEqual(await client.adjustNotificationsPermissions(), false);
      sinon.assert.notCalled(shell);
    });
  });
});
