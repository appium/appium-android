import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {CONTEXT_UPDATED_EVENT_OBSOLETE, LOG_ENTRY_ADDED_EVENT} from '../../../lib/commands/bidi/constants.js';
import {BIDI_EVENTS} from '../../../lib/commands/bidi/events.js';
import {
  MEDIA_ENDED_EVENT,
  MEDIA_FORMAT_CHANGED_EVENT,
  MEDIA_STARTED_EVENT,
  MEDIA_UNITS_EVENT,
} from '../../../lib/commands/media-stream/constants.js';
import {AndroidDriver} from '../../../lib/driver.js';

describe('BiDi events', function () {
  const declared = Object.entries(BIDI_EVENTS).flatMap(([module, events]) =>
    Object.keys(events).map((event) => `${module}.${event}`),
  );

  it('should declare the events that the driver emits without the appium: prefix', function () {
    assert.ok(declared.includes(LOG_ENTRY_ADDED_EVENT));
    assert.ok(declared.includes(CONTEXT_UPDATED_EVENT_OBSOLETE));
  });

  it('should declare the events of the media stream', function () {
    for (const event of [MEDIA_STARTED_EVENT, MEDIA_FORMAT_CHANGED_EVENT, MEDIA_UNITS_EVENT, MEDIA_ENDED_EVENT]) {
      assert.ok(declared.includes(event), event);
    }
  });

  it('should be exposed by the driver class', function () {
    assert.equal((AndroidDriver as {newBidiEvents?: unknown}).newBidiEvents, BIDI_EVENTS);
  });
});
