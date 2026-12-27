# appium-android

> Monorepo containing Android-specific packages for [Appium](https://appium.io)

## Packages

- [`appium-adb`][]: Node.js wrapper over Android Debug Bridge (adb)
- [`@appium/apksim`][]: Node.js wrapper for the experimental Android CLI APK simulator
- [`android-apidemos`][]: Fork of Google's ApiDemos Android app, used for testing Appium
- [`appium-chromedriver`][]: Node.js wrapper around Chromedriver
- [`appium-android-driver`][]: Base Android driver (UiAutomator and Chrome support) for Appium
- [`compose-playground`][]: Jetpack Compose fixture app for Android UI exploration and testing
- [`appium-uiautomator2-server`][]: Netty server running on the device that executes UiAutomator2 commands
- [`io.appium.settings`][]: Android app for dealing with device settings, plus its Node.js client

## Optional: CodeGraph for local code navigation

If you want a local semantic index for this repository, you can install [CodeGraph](https://github.com/colbymchenry/codegraph) locally and initialize it in the repo:

```bash
curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/1dd70eb2f9987e2110f8962557f467f6107a94ae/install.sh | CODEGRAPH_VERSION=v1.6.7 sh
export PATH="$HOME/.local/bin:$PATH" # add this to your shell profile too
cd "<project folder>"
codegraph init
codegraph --version # expected: 1.6.7
```

CodeGraph builds a local knowledge graph of symbols and call paths so AI coding agents can answer questions and navigate the codebase faster with fewer file reads and reduced token consumption.

The repository already ships the agent configuration, so `codegraph install` is not needed. If your agent does not pick it up, run `codegraph install --print-config <agent-id>` and add the printed snippet to your user config. This writes no files, and an unknown ID lists the supported ones.

## More Info

See the main [Appium site](https://appium.io) or [Appium GitHub repository](https://github.com/appium/appium).

[`android-apidemos`]: https://github.com/appium/appium-android/tree/main/packages/android-apidemos
[`appium-adb`]: https://github.com/appium/appium-android/tree/main/packages/adb
[`@appium/apksim`]: https://github.com/appium/appium-android/tree/main/packages/apksim
[`appium-chromedriver`]: https://github.com/appium/appium-android/tree/main/packages/chromedriver
[`appium-android-driver`]: https://github.com/appium/appium-android/tree/main/packages/driver-lib
[`compose-playground`]: https://github.com/appium/appium-android/tree/main/packages/compose-playground
[`appium-uiautomator2-server`]: https://github.com/appium/appium-android/tree/main/packages/uiautomator2-server
[`io.appium.settings`]: https://github.com/appium/appium-android/tree/main/packages/settings

## License

Apache-2.0
