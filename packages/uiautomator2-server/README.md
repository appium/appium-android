
# appium-uiautomator2-server

[![NPM version](http://img.shields.io/npm/v/appium-uiautomator2-server.svg)](https://npmjs.org/package/appium-uiautomator2-server)
[![Downloads](http://img.shields.io/npm/dm/appium-uiautomator2-server.svg)](https://npmjs.org/package/appium-uiautomator2-server)

A netty server that runs on the device listening for commands and executes using UiAutomator V2.

## Repeated W3C touch taps

The server schedules at least two synchronized taps in one Actions command.
Start with no pointers down. Each tap uses a zero-duration viewport move,
primary button down, hold pause and up. Corresponding pauses on tapping
fingers must match and last 40–250 ms. An empty pause has no duration or zero.

- **All fingers tap.** Separate taps with a gap pause and end on the last up.
- **Some fingers stay down.** Stationary fingers start with a zero-duration
  viewport move and down, pause through the taps, then lift together. Their
  pauses must be empty or match a simultaneous tap pause. Tapping fingers
  start with two empty pauses and a 40–250 ms lead-in, include a gap after
  every tap (even the last), then pause for the stationary lift with an empty
  pause. Timing starts at the first independent tap in the active window.

The server schedules presses at the requested millisecond offsets and
resolves the next target window during the gap. Android synchronizes windows
before the first finger goes down and after the last finger lifts. To leave
room for this work, the server estimates the cost of a lift from recent
synchronous dispatch times, with 25% headroom. When that cost would leave
less than 40 ms of rest, it starts the lift up to 20 ms earlier. This can
shorten individual holds. With stationary fingers, the advance is also
limited to half the amount by which the hold exceeds the gap, so equal
holds and gaps get no advance. The last tap and stationary lift never
advance.

After synchronous injection of the last finger returns, the server always
waits at least 20 ms before lifting and at least 40 ms after the last lift
before pressing again. After a late press, the scheduler recovers at most
2 ms per tap. If a tick starts more than 20 ms late, later deadlines
shift by that delay. On a slow device these safeguards
can extend the sequence. Android may deliver individual fingers and app
callbacks at different times.

## building project

build the android project using below commands

`./gradlew clean assembleServerDebug assembleServerDebugAndroidTest`

You can also build with specific version name and version code using this command.
`./gradlew -PversionName=8.0.0 -PversionCode=300 clean assembleServerDebug assembleServerDebugAndroidTest`

## Starting server

push both src and test apks to the device and execute the instrumentation tests.

`adb shell am instrument -w io.appium.uiautomator2.server.test/androidx.test.runner.AndroidJUnitRunner`

## run unitTest

build the unitTest flavor using the below commands

`./gradlew clean assembleE2ETestDebug assembleE2ETestDebugAndroidTest`

unitTest flavor contains tests for handlers and can be invoked by using following command

`./gradlew clean connectedE2ETestDebugAndroidTest`

the above command takes care about installing the AUT apk in to the testing device/emulator before running the tests.

you can also invoke the test using below command

`adb shell am instrument -w io.appium.uiautomator2.e2etest.test/androidx.test.runner.AndroidJUnitRunner`

Note: AUT apk should be installed before executing above command.

## Development tests

Server JVM unit tests, including XPath 2.0 selector coverage:

```bash
npm run test:android
```

The XPath 2.0 engine lives in the shared [`xpath2-processor`](../xpath2-processor/README.md) package, which is consumed as a [JitPack](https://jitpack.io/#appium/appium-android) artifact (pass `-PxpathLocal` to Gradle, or set `XPATH2_LOCAL=1`, to build it from source instead; the processor needs Gradle 9). The evaluation of an XPath 2.0 query is limited to 10 seconds and 64 MB of estimated memory (the defaults of [`EvaluationLimits`](../xpath2-processor/docs/evaluation-limits.md)), and a query of more than 10,000 characters is refused, as parsing is not covered by the limits; each of these fails with `invalid selector`. The XML document and the matches that are returned are not part of the memory budget, so these are not hard bounds for a whole request. Its own PsychoPath test suite runs with `npm run test:java --workspace @appium/xpath2-processor`.

## Native input recorder tests

The connected E2E task installs ApiDemos 6.2.0. CI runs `InputEventsTest` by default.
The tests check touch and mouse events, pressure, gesture timing, and the effect of
replacing the Activity or returning from Home and Settings.

To run just these tests, unlock the test emulator and run this command from the package directory.

```sh
./gradlew connectedE2eTestDebugAndroidTest \
  "-Pandroid.testInstrumentationRunnerArguments.class=io.appium.uiautomator2.unittest.test.InputEventsTest"
```

If Android rejects the installation because the existing ApiDemos build is newer or
signed with a different key, run `adb uninstall io.appium.android.apis` on the test
emulator and retry. This removes the app and its data.

## Releases

Versioned and published by `@appium/releaser` together with the other monorepo packages (Conventional Commits). The version bump syncs `gradle.properties` (`versionName` / `versionCode`); `prepublishOnly` builds and signs the APKs, and the release workflow attaches them to the GitHub release.

## Other Sections

* [WIKI](https://github.com/appium/appium-uiautomator2-server/wiki)
* [XPath2 processor](../xpath2-processor/README.md)
