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

The server validates the request structure before dispatch. It checks pointer
and wheel bounds when it reaches each action in input source order. For example,
if a key press precedes an out-of-range scroll in one tick, the key press can
reach the app. A key press after that scroll is skipped. Android may receive a
canceled key release or touch cancellation during cleanup. The server stores
move targets for future requests only after the command succeeds. Re-establish
the intended position after a failure. Replaying an entire request can repeat
side effects.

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
