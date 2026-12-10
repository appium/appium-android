import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import {ADB} from 'appium-adb';
import sinon from 'sinon';

import {SettingsApp} from '../../lib/client.js';
import {WIFI_CONNECTION_SETTING_ACTION, WIFI_CONNECTION_SETTING_RECEIVER} from '../../lib/constants.js';

describe('network', function () {
  let sandbox: sinon.SinonSandbox;
  let adb: ADB;
  let client: SettingsApp;
  let shell: sinon.SinonStub;
  let broadcast: sinon.SinonStub;
  let getApiLevel: sinon.SinonStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    adb = new ADB();
    client = new SettingsApp({adb});
    shell = sandbox.stub(adb, 'shell').resolves('');
    getApiLevel = sandbox.stub(adb, 'getApiLevel').resolves(30);
    broadcast = sandbox.stub(client, 'checkBroadcast').resolves('result=-1');
  });
  afterEach(function () {
    sandbox.restore();
  });

  describe('setWifiState', function () {
    it('should use svc on emulators', async function () {
      await client.setWifiState(true, true);
      await client.setWifiState(false, true);
      assert.deepStrictEqual(shell.args, [[['svc', 'wifi', 'enable']], [['svc', 'wifi', 'disable']]]);
      sinon.assert.notCalled(getApiLevel);
    });

    it('should use the wifi service command on API 30 and above', async function () {
      await client.setWifiState(true);
      await client.setWifiState(false);
      assert.deepStrictEqual(shell.args, [
        [['cmd', '-w', 'wifi', 'set-wifi-enabled', 'enabled']],
        [['cmd', '-w', 'wifi', 'set-wifi-enabled', 'disabled']],
      ]);
      sinon.assert.notCalled(broadcast);
    });

    it('should use the Settings app below API 30', async function () {
      getApiLevel.resolves(29);
      await client.setWifiState(false);
      const wifiArgs = (state: string) => [
        '-a',
        WIFI_CONNECTION_SETTING_ACTION,
        '-n',
        WIFI_CONNECTION_SETTING_RECEIVER,
        '--es',
        'setstatus',
        state,
      ];
      sinon.assert.calledOnceWithExactly(broadcast, wifiArgs('disable'), 'disable WiFi');
      await client.setWifiState(true);
      sinon.assert.calledWithExactly(broadcast, wifiArgs('enable'), 'enable WiFi');
      sinon.assert.notCalled(shell);
    });
  });

  describe('setDataState', function () {
    it('should use svc on emulators', async function () {
      await client.setDataState(true, true);
      await client.setDataState(false, true);
      assert.deepStrictEqual(shell.args, [[['svc', 'data', 'enable']], [['svc', 'data', 'disable']]]);
    });

    it('should use the phone service command on real devices', async function () {
      await client.setDataState(true);
      await client.setDataState(false);
      assert.deepStrictEqual(shell.args, [[['cmd', 'phone', 'data', 'enable']], [['cmd', 'phone', 'data', 'disable']]]);
    });

    it('should report the error output if the command fails', async function () {
      const err = Object.assign(new Error('Command failed'), {stderr: 'cmd: Failure calling service phone'});
      shell.rejects(err);
      await assert.rejects(client.setDataState(true), (e: Error) => {
        assert.match(e.message, /Cannot change the data state.*Failure calling service phone/);
        assert.strictEqual(e.cause, err);
        return true;
      });
    });
  });
});
