
# appium-uiautomator2-server

[![NPM version](http://img.shields.io/npm/v/appium-uiautomator2-server.svg)](https://npmjs.org/package/appium-uiautomator2-server)
[![Downloads](http://img.shields.io/npm/dm/appium-uiautomator2-server.svg)](https://npmjs.org/package/appium-uiautomator2-server)

A netty server that runs on the device listening for commands and executes using UiAutomator V2.

[Repeated W3C touch taps and timing limits](docs/repeated-taps.md)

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

## W3C Actions pointer types

The server advertises `supportsActionsPointerPolicy: true` in `GET /status`. When a
session sets `appium:useNativePointerTypes` to `false`, the server validates the request
and uses touch for every pointer source. When the capability is `true` or absent,
the server honors explicit `mouse`, `pen`, and `touch` types and requires a single
effective pointer type per request. An omitted pointer type defaults to touch.

Send a nonnegative integer `button` on `pointerDown` and `pointerUp`, including
`button: 0` for a primary touch. Each `pointerMove` needs numeric `x` and `y`
offsets. Use `viewport`, `pointer`, or an element reference for `origin`.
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

Run the [accepted WebDriver Actions corpus](test/conformance/actions/README.md) directly against the server on a disposable Android emulator.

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
