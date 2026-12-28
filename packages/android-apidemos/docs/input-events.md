# Inspect input events

Open **Views → Input Events → Touch Event Recorder** (`.view.InputEvents`) or
**Gesture Timing** (`.view.GestureTiming`). Tap, drag, or press multiple fingers
inside the input area, then press **Read**. The `event_history` text contains a JSON
snapshot. Wait for its `revision` to increase after pressing **Read** or **Reset**
before inspecting the results or starting the next gesture. These two controls are
outside the recorded area. The recorder retains the last 128 dispatched touch
events, before child views split them. When many fingers are involved, the report
keeps only the newest complete events that fit in 98,000 characters so accessibility
clients receive valid JSON. Compare `events.length` with `eventCount` for the
number retained versus the total since Reset. The recorder excludes
historical samples and hover events. Coordinates are in screen pixels and times are
Android uptime in milliseconds. Pointer IDs are Android IDs, not WebDriver source names.

Use `clicks`, `longClicks`, `lastClicked` and `doubleTaps` to compare widget callbacks
with the event stream. Double taps are detected independently by GestureDetector.
**Reset** clears the recording and target state. On Gesture Timing it preserves the
live clock and the selected Check handler delay (0, 120 or 350 ms). The delay simulates
a slow UI callback only on the top checkbox. Use **Move target** to test whether
an element origin is resolved after an earlier action changes its position.

Start vertical drags on the pad to record the full gesture. On small screens,
swipe outside the pad to scroll the controls and reach the lower targets. Drag the bottom
checkbox within its own viewport to distinguish scrolling from a click. Reset
returns both scroll positions to the top. The clock pauses while the screen is
stopped. Recreating the Activity (for example, by rotating the device) starts
an empty recording with default controls and advances the saved revision.

The live clock updates the pad every 100 ms to simulate a busy screen. These
updates can keep accessibility from becoming idle, so UiAutomator2 commands
may wait for the full `waitForIdleTimeout`. If this slows a test, turn off the
clock or temporarily lower that setting and restore it after the test.
