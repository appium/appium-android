# Native W3C Actions

## Differences from WebDriver

This guide compares native Android requests at the UiAutomator2 server with
the [23 December 2026 WebDriver Working Draft](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#actions). The driver may
convert explicit `mouse` or `pen` input to `touch` before the server sees it.
The tables describe the values **received by the server**.

### Defaults and accepted input

| Input | WebDriver draft | Native server |
| --- | --- | --- |
| Missing `pointerType` | [Default to mouse](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-default-pointer-parameters). | Default to touch, even if `parameters` is absent. Send `mouse` or `pen` explicitly for those tools. |
| Missing `button` on `pointerDown` or `pointerUp` | [Require a nonnegative integer](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-process-a-pointer-up-or-pointer-down-action). | Use `0` for the primary button. |
| Missing `x` or `y` on `pointerMove` | [Require both numbers for every origin](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-process-a-pointer-move-action). | Default each missing offset to zero for a pointer or element origin. A viewport move still requires both coordinates. |
| First `pointerDown` or pointer-relative move | A [new pointer](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#pointer-input-source) starts at `(0, 0)`. | Return `invalid argument` until a viewport or element move establishes a position. Position the pointer again after Release Actions. |
| Element origin on a move or wheel scroll | Use the [WebDriver element identifier](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-web-element-identifier). | Also accept a legacy `ELEMENT` reference or a bare element UUID. Use a WebDriver element reference for `scrollIntoView`. |

Omission and explicit `null` are distinct. For example, omitting `parameters`
selects touch, but `parameters: null` returns `invalid argument` before input.
The same distinction applies to `pointerType`, `button` and move offsets.

### Input state and native limits

| Case | WebDriver draft | Native server |
| --- | --- | --- |
| Reuse a pointer ID across commands | The literal [source lookup rule](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-get-or-create-an-input-source) rejects an existing pointer source. | Allow the same ID and tool so a gesture can span requests. Changing source type or tool returns `invalid argument` until [Release Actions](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#release-actions). |
| Multiple sources | The draft [processes each source](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-process-an-input-source-action-sequence) without a request-wide tool restriction. | Use distinct IDs within a request and one effective pointer type. Only touch supports multiple pointers. |
| Multiple buttons on one pointer | [Pointer down](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-a-pointerdown-action) adds a button to a set of pressed buttons. | Pressing another button while one is held on the same pointer returns `invalid argument`. Release the first button before switching. |
| `pointerCancel` during multi-touch | [Cancel the specified pointer](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-a-pointercancel-action). | Canceling an active finger cancels the entire Android touch gesture, including the other fingers. |
| Wheel deltas | [Scroll processing](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-process-a-wheel-action) requires integer deltas. | Accept numeric fractions. Round each total once with Java `Math.round` before distributing it over the scroll. For example, `1.5` becomes `2` and `-1.5` becomes `-1`. |
| Wheel duration | The draft sets no 60-second cap. | Reject wheel scrolls over 60,000 ms, including inherited tick durations. The cap does not apply to `pointerMove`. |
| Numeric ranges | [WebDriver integers](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-integer) extend to the JavaScript safe integer limits. | Rounded wheel deltas must fit a signed 32-bit integer. Button numbers must be between 0 and 2,147,483,647. |

## Input validation and dispatch

The server checks the `actions` array, source objects and pointer parameters
before dispatch. An unsupported pointer type such as `stylus` returns
`invalid argument`. Use `pen` for a stylus.

Wheel `scroll` requires integer `x` and `y` and numeric `deltaX` and `deltaY`.
Numeric strings are invalid. If both deltas round to zero, the server still
checks the target but sends no scroll event. Omit `origin`
for the viewport or specify `"viewport"` or an element. Both `null` and
`"pointer"` are invalid wheel origins. For an element-relative pointer move,
an unknown element ID can fail before dispatch even though the server checks
the target bounds later.

For [pointer moves](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-a-pointermove-action) and [wheel scrolls](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-a-scroll-action), the draft
checks inclusive viewport bounds in CSS pixels. The server uses the selected
Android display in pixels. It checks the resolved target at dispatch.
A coordinate below zero or greater than the width or height returns
`move target out of bounds` and stops later actions in the tick and all later ticks.

Android hit testing excludes the right and bottom edges. For wheel input
only, the server maps an exact width or height to the last pixel on that axis
when injecting the event. On a 1080 × 2400 display, a scroll at `(1080, 2400)`
reaches Android at `(1079, 2399)`. A scroll at `(1081, 2400)` fails.

A `pointerMove` can last longer than 60 seconds, either explicitly or by
inheriting a tick duration. The server generates intermediate samples during
dispatch. If a wheel scroll shares a 61-second move's tick, give the scroll
its own duration, such as `0`. Otherwise it inherits 61 seconds and the server
rejects the request before dispatch.

See [repeated touch taps](repeated-taps.md) for the timing requirements
of synchronized taps.

## Partial execution and retries

**Check the app before retrying a failed Actions request.** An error can
arrive after the app has already received input.

The [WebDriver Perform Actions steps 5 and 6](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#perform-actions)
separate validation from dispatch. During [extraction](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-extract-an-action-sequence),
an invalid action such as a negative pause duration rejects the request with
`invalid argument` before any input is dispatched. The viewport
coordinate `x = -1` passes the integer check. The [scroll dispatch algorithm (steps 4–6)](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-a-scroll-action)
checks bounds when the scroll runs.

### Example with a later out-of-bounds scroll

Send this body to `POST /session/{sessionId}/actions` with an empty text
field focused. Actions at the same index in each source share a tick. The
wheel source comes first, so the server attempts its scroll before the key
press at index 2.

```json
{
  "actions": [
    {
      "type": "wheel",
      "id": "w",
      "actions": [
        {"type": "pause", "duration": 20},
        {"type": "pause", "duration": 20},
        {"type": "scroll", "x": -1, "y": 20, "deltaX": 0, "deltaY": 100, "duration": 0}
      ]
    },
    {
      "type": "key",
      "id": "keys",
      "actions": [
        {"type": "keyDown", "value": "a"},
        {"type": "keyUp", "value": "a"},
        {"type": "keyDown", "value": "b"},
        {"type": "keyDown", "value": "a"}
      ]
    }
  ]
}
```

Both versions return HTTP 500 with `move target out of bounds`.

| Stage | Previous `main` ([5331b5a](https://github.com/appium/appium-android/blob/5331b5a1eddd9545cff8ff409fd6a5308928dc56/packages/uiautomator2-server/app/src/main/java/io/appium/uiautomator2/utils/w3c/ActionsExecutor.java#L411-L426)) | Current server |
| --- | --- | --- |
| Before dispatch | Checks every viewport wheel target and rejects the request | Accepts the request structure |
| Ticks 0 and 1 | No input | Presses and releases `a` |
| Tick 2 | Never starts | The scroll fails at `x = -1`. The server skips `b` in the same tick. |
| Tick 3 | Never starts | Skips the final `a` |

[Dispatch tick actions](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-tick-actions)
invokes actions in source order. A failure propagates through
[`try`](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-try), stopping the rest of that tick and
[later ticks](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-actions-inner).
This ordering concerns dispatch. The app can process events asynchronously.

### Retrying safely

The draft specifies no general rollback. Android cleanup can send a canceled
key release or cancel a gesture. It cannot undo text edits or clicks.
If the field already contains `a`, replaying the whole request can produce
`aa` even when the scroll fails again. Check the field and focus, correct
the scroll target and send only the remaining intended operations. For
example, if only the scroll is still needed, send just the corrected scroll.
The two skipped key actions are both presses. If you also intend to type
`b` and `a`, pair each `keyDown` with a matching `keyUp` on the same source
so the keys do not remain held.

Check for held keys and contacts before continuing.
Release Actions can itself trigger a click. After release, position the
pointer again before pressing or moving relative to it.

The server saves move targets for future requests only after the command
succeeds. Re-establish the intended position after a failure.

## Native mappings and limits

The draft describes a browser viewport and web events. Android can group
contacts in one motion event. A WebDriver action does not imply a particular
number of events observed by the app.

- **Element coordinates.** WebDriver uses the [in-view center](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-get-coordinates-relative-to-an-origin).
  The server uses the center of the Android element bounds and adds the offsets.
- **Contact and pen properties.** Width and height map to Android touch major
  and minor axes. For a pen, altitude and azimuth take precedence over tiltX and
  tiltY. Barrel rotation requires a framework twist axis. Tangential pressure
  is validated only. See the
  [Android motion axes](https://developer.android.com/reference/android/view/MotionEvent).
  Hardware, the input dispatcher and the app can change which values are observable.
- **`scrollIntoView`.** The [draft](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-a-scrollintoview-action) specifies instant scrolling and
  alignment. For this action on a `none` source, empty node bounds cause an
  `element not interactable` error. With nonempty bounds, it skips a visible node unless
  `onlyIfNecessary` is false. Otherwise it asks Android to
  [show the node](https://developer.android.com/reference/android/view/accessibility/AccessibilityNodeInfo.AccessibilityAction#ACTION_SHOW_ON_SCREEN).
  If Android declines the request for a hidden node, the server returns
  `element not interactable`. The server validates `block` and `inline`, but
  the view controls alignment and animation.
  Success does not guarantee that the node became visible.
- **Text input.** The draft describes [keyboard events](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#dfn-dispatch-a-keydown-action). The server
  can insert a multi-code-point grapheme, such as a letter with a combining
  accent, into a focused editable field without a physical key event. Check the
  resulting text when that is the intended effect.
