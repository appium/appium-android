
# appium-uiautomator2-server

[![NPM version](http://img.shields.io/npm/v/appium-uiautomator2-server.svg)](https://npmjs.org/package/appium-uiautomator2-server)
[![Downloads](http://img.shields.io/npm/dm/appium-uiautomator2-server.svg)](https://npmjs.org/package/appium-uiautomator2-server)

A netty server that runs on the device listening for commands and executes using UiAutomator V2.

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

## Releases

Versioned and published by `@appium/releaser` together with the other monorepo packages (Conventional Commits). The version bump syncs `gradle.properties` (`versionName` / `versionCode`); `prepublishOnly` builds and signs the APKs, and the release workflow attaches them to the GitHub release.

## Other Sections

* [WIKI](https://github.com/appium/appium-uiautomator2-server/wiki)
* [XPath2 processor](../xpath2-processor/README.md)

### Native input recorder tests

Set `APPIUM_INPUT_EVENTS_APK` to the absolute path of an ApiDemos debug APK containing
`.view.InputEvents` and `.view.GestureTiming`. The connected test task installs that APK
instead of the pinned release, which predates these screens. Without the variable the
recorder tests are skipped. Use an emulator with a compatible signing key.

To run just these tests with the AUT and both E2E APKs already installed:

```sh
adb shell am instrument -w -e inputEvents true \
  -e class io.appium.uiautomator2.unittest.test.InputEventsTest \
  io.appium.uiautomator2.e2etest.test/androidx.test.runner.AndroidJUnitRunner
```

The touch tests also replace the recorder Activity and return from Home and Settings
to check that interrupted contacts cannot click a new window and that a new
press can reuse the source's position. Run on an unlocked device.

Use `-e inputEvents all` on a build that also includes stateful mouse input and
tick-time element resolution to exercise mouse cancellation, release and relative
movement after window loss, explicit pause timing, and tapping a target after it moves.
