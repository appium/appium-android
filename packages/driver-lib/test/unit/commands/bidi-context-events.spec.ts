import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {AndroidDriver} from '../../../lib/driver.js';

describe('notifyBiDiContextChange', function () {
  it('should emit the context update events with the automation name and the context', async function () {
    const driver = new AndroidDriver();
    Object.assign(driver.opts, {automationName: 'UiAutomator2'});
    driver.getCurrentContext = async () => 'WEBVIEW_1';
    const events: {method: string; params: object}[] = [];
    driver.eventEmitter.on('bidiEvent', (event) => events.push(event));

    await driver.notifyBiDiContextChange();

    const params = {name: 'WEBVIEW_1', type: 'WEB'};
    assert.deepEqual(events, [
      {method: 'appium:uiautomator2.contextUpdated', params},
      {method: 'appium.contextUpdated', params},
    ]);
  });
});
