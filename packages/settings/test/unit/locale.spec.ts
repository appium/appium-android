import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {ADB} from 'appium-adb';
import sinon from 'sinon';

import {SettingsApp} from '../../lib/client.js';
import {
  LOCALE_SETTING_ACTION,
  LOCALE_SETTING_RECEIVER,
  LOCALES_LIST_SETTING_ACTION,
  LOCALES_LIST_SETTING_RECEIVER,
} from '../../lib/constants.js';

const localeArgs = (extras: string) => [
  '-a',
  LOCALE_SETTING_ACTION,
  '-n',
  LOCALE_SETTING_RECEIVER,
  ...extras.split(' '),
];

function broadcastError(output: string): Error {
  return Object.assign(new Error(`Cannot execute the 'set device locale' action`), {output});
}

describe('locale', function () {
  let sandbox: sinon.SinonSandbox;
  let adb: ADB;
  let client: SettingsApp;
  let broadcast: sinon.SinonStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    adb = new ADB();
    client = new SettingsApp({adb});
    broadcast = sandbox.stub(client, 'checkBroadcast').resolves('Broadcast completed: result=-1');
  });
  afterEach(function () {
    sandbox.restore();
  });

  describe('setDeviceLocale', function () {
    let requireRunning: sinon.SinonStub;
    beforeEach(function () {
      requireRunning = sandbox.stub(client, 'requireRunning').resolves(client);
    });

    it('should normalize the case of language and country', async function () {
      sandbox.stub(adb, 'getDeviceLocale').resolves('ja-JP');
      await client.setDeviceLocale('EN', 'us');
      sinon.assert.alwaysCalledWithExactly(broadcast, localeArgs('--es lang en --es country US'), 'set device locale');
    });

    it('should send the locale broadcast once when it succeeds', async function () {
      sandbox.stub(adb, 'getDeviceLocale').resolves('ja-JP');
      await client.setDeviceLocale('en', 'US');
      sinon.assert.calledOnce(broadcast);
      sinon.assert.notCalled(requireRunning);
    });

    it('should pass the script', async function () {
      sandbox.stub(adb, 'getDeviceLocale').resolves('zh-CN');
      await client.setDeviceLocale('zh', 'cn', 'Hans');
      const args = localeArgs('--es lang zh --es country CN --es script Hans');
      sinon.assert.alwaysCalledWithExactly(broadcast, args, 'set device locale');
    });

    it('should do nothing if the locale is already set', async function () {
      const getDeviceLocale = sandbox.stub(adb, 'getDeviceLocale').resolves('zh-hans-cn');
      await client.setDeviceLocale('ZH', 'cn', 'Hans');
      getDeviceLocale.resolves('en-us');
      await client.setDeviceLocale('en', 'US');
      sinon.assert.notCalled(broadcast);
    });

    it('should require language and country', async function () {
      const getDeviceLocale = sandbox.stub(adb, 'getDeviceLocale').resolves('ja-JP');
      await assert.rejects(client.setDeviceLocale(' ', 'US'), /Language name must be provided/);
      await assert.rejects(client.setDeviceLocale('en', ''), /Country name must be provided/);
      sinon.assert.notCalled(getDeviceLocale);
    });

    it('should restart the Settings app and retry if hidden APIs are not available yet', async function () {
      sandbox.stub(adb, 'getDeviceLocale').resolves('ja-JP');
      broadcast.onFirstCall().rejects(broadcastError('java.lang.NoSuchMethodException: updateConfiguration'));
      await client.setDeviceLocale('en', 'US');
      sinon.assert.calledOnceWithExactly(requireRunning, {shouldRestoreCurrentApp: true, forceRestart: true});
      sinon.assert.calledTwice(broadcast);
      assert.ok(requireRunning.firstCall.calledBefore(broadcast.secondCall));
    });

    it('should not retry other failures or a second failure', async function () {
      sandbox.stub(adb, 'getDeviceLocale').resolves('ja-JP');
      broadcast.rejects(broadcastError('java.lang.SecurityException: Permission denial'));
      await assert.rejects(client.setDeviceLocale('en', 'US'), /set device locale/);
      sinon.assert.notCalled(requireRunning);
      sinon.assert.calledOnce(broadcast);

      broadcast.resetHistory();
      broadcast.rejects(broadcastError('java.lang.NoSuchMethodException: updateConfiguration'));
      await assert.rejects(client.setDeviceLocale('en', 'US'), /set device locale/);
      sinon.assert.calledOnce(requireRunning);
      sinon.assert.calledTwice(broadcast);
    });
  });

  describe('listSupportedLocales', function () {
    it('should decode the list of locales', async function () {
      const items = [
        {language: 'English', country: 'United States', locale: 'en_US'},
        {language: '中文', country: '中国', locale: 'zh_CN_#Hans'},
      ];
      const data = Buffer.from(JSON.stringify({items})).toString('base64');
      broadcast.resolves(`Broadcasting: Intent { act=${LOCALES_LIST_SETTING_ACTION} }\nresult=-1, data="${data}"`);
      assert.deepStrictEqual(await client.listSupportedLocales(), items);
      sinon.assert.calledOnceWithExactly(
        broadcast,
        ['-a', LOCALES_LIST_SETTING_ACTION, '-n', LOCALES_LIST_SETTING_RECEIVER],
        'list supported locales',
      );
    });

    it('should fail if the output has no data', async function () {
      broadcast.resolves('Broadcast completed: result=-1');
      await assert.rejects(client.listSupportedLocales(), /Cannot retrieve the list of supported device locales/);
    });
  });
});
