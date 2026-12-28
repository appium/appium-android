# android-apidemos

A fork of Google's Android ApiDemos application, used for testing Appium.

## Requirements

- Java 17
- Node.js (npm)

## Building

```bash
npm install
npm run build:debug --workspace android-apidemos
```

Debug APK: `app/build/outputs/apk/debug/app-debug.apk`

Release (unsigned): `npm run build:release --workspace android-apidemos` → `app/build/outputs/apk/release/app-release-unsigned.apk`

## Download

The `android-apidemos@X.Y.Z` entries on [GitHub Releases](https://github.com/appium/appium-android/releases) include `ApiDemos-debug.apk` and `ApiDemos-release.apk`:

```text
https://github.com/appium/appium-android/releases/download/android-apidemos%40X.Y.Z/ApiDemos-debug.apk
```

## Releases

Versioned by `@appium/releaser` together with the other monorepo packages (Conventional Commits). The version bump syncs `package.json` and `app/build.gradle` (`versionName` / `versionCode`), and the release workflow attaches the APKs to the GitHub release. The package is private and not published to npm.

## Inspect input events

Open **Views → Input Events → Touch Event Recorder** (`.view.InputEvents`) or
**Gesture Timing** (`.view.GestureTiming`). Tap, drag, or press multiple fingers
inside the input area, then press **Read**. The `event_history` text contains a JSON
snapshot. Wait for its `revision` to increase after pressing **Read** or **Reset**
before inspecting the results or starting the next gesture. These two controls are
outside the recorded area. The recorder retains
the last 128 dispatched touch events, before child views split them. It excludes
historical samples and hover events. Coordinates are in screen pixels and times are
Android uptime in milliseconds. Pointer IDs are Android IDs, not WebDriver source names.

Use `clicks`, `longClicks`, `lastClicked` and `doubleTaps` to compare widget callbacks
with the event stream. Double taps are detected independently by GestureDetector.
**Reset** clears the recording and target state. On Gesture Timing it preserves the
live clock and the selected Check handler delay (0, 120 or 350 ms). The delay simulates
a slow UI callback only on the top checkbox. Use **Move target** to test whether
an element origin is resolved after an earlier action changes its position.
