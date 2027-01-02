# Native W3C Actions

## Pointer types

The server uses the pointer type in the request. Explicit `mouse`, `pen` and
`touch` sources use the corresponding Android input tool. An omitted type
defaults to touch for compatibility with native clients. Use a single effective
pointer type per request. Multiple simultaneous pointers require touch.

The UiAutomator2 driver decides whether to preserve explicit types or convert
them to touch before sending the request. Direct server clients should send
`pointerType: "touch"` for finger gestures.

## Input validation and dispatch

`GET /status` reports `validatesActions: true` when the server checks the
raw `actions` array, source objects and pointer parameters before dispatch.
In a fresh session, an empty array succeeds without input. A non-object `parameters` value
(including `null`) or a `pointerType` other than `touch`, `mouse` or `pen`
on a pointer source returns `invalid argument` before any source runs.
Clients connecting to older servers without this flag should check these
fields before forwarding a request. Later dispatch errors can still leave
partial input, as described below.

For compatibility with native clients, `pointerDown` and `pointerUp` default
to `button: 0` when omitted. An explicit button must be a nonnegative integer.
With `origin: "pointer"` or an element reference, each omitted `pointerMove`
offset defaults to zero. The viewport origin (including an omitted origin)
requires both `x` and `y`. Explicit null values are invalid.
The server also accepts legacy `ELEMENT` references and bare element UUIDs.

At each move tick, the server checks the resolved target against the selected
Android display in pixels. Both limits are inclusive (`0 ≤ x ≤ width` and
`0 ≤ y ≤ height`). An out-of-range move returns `move target out of bounds`
and stops later actions in that tick and all subsequent ticks.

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

## Source state and duration limits

A new pointer has no initial position. Before a press or a pointer-relative
move, position it with a viewport or element move. Repeat this after Release
Actions. Each source ID retains its type and each pointer retains its tool
type across commands until Release Actions clears the sources.

Wheel targets use the same inclusive display bounds as pointer moves.
Android excludes the right and bottom edges from hit testing. For wheel input
only, the server maps an exact width or height to the last pixel on that axis.
Coordinates beyond the display still fail.
Use viewport or element origins for wheel input. Explicit null is invalid.
Pointer moves and wheel scrolls have a native duration limit of 60 seconds
per action, including inherited durations, to bound the number of samples.
Split longer movements into shorter actions.

See [repeated touch taps](repeated-taps.md) for the timing requirements
of synchronized taps.

## Native mappings and limits

The reference is the [23 December 2026 WebDriver Actions draft](https://www.w3.org/TR/2026/WD-webdriver2-20261223/#actions).
Android display pixels stand in for CSS viewport coordinates. Contact width
and height map to Android touch major and minor axes. For a pen, altitude
and azimuth take precedence over tiltX and tiltY. Barrel rotation requires a
framework twist axis. Tangential pressure is validated only. See the
[Android motion axes](https://developer.android.com/reference/android/view/MotionEvent).
Hardware, the input dispatcher and the app can change which values are observable.

A none source can request `scrollIntoView` with a WebDriver `element` reference.
The server skips a visible node unless `onlyIfNecessary` is false. It asks
the view to [show the node](https://developer.android.com/reference/android/view/accessibility/AccessibilityNodeInfo.AccessibilityAction#ACTION_SHOW_ON_SCREEN).
The view controls alignment and animation. The server validates `block` and
`inline` but cannot force CSS alignment or guarantee visibility after a request.

For a multi-code-point key such as a letter with a combining accent, the
server uses a focused editable field when Android cannot represent the cluster
as a key. The field can receive text without a matching physical key event.
