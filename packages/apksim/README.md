# @appium/apksim

Run the experimental Google Android CLI APK simulator from Node.js. Each
`ApkSim` object selects a named local instance for package management, app launches and
instrumentation. The caller owns the test APK, its signing configuration and
any protocol spoken by the running instrumentation.

## Requirements

- Linux x64 or macOS arm64. On native Windows, `ApkSim.create()` throws
  `ApkSimEnvironmentError` before looking up the CLI. Run both Node.js and
  Android CLI inside x64 Linux under WSL 2 and keep the simulator's home
  directory on the Linux filesystem.
- A trusted Android CLI with `apksim am instrument` support. The only version
  tested so far is 1.1.17205650 on Linux x64 under WSL 2.
- Trusted APKs. App code runs on the host. Keep executable and file paths
  under host control.

The package sets `ANDROID_CLI_APKSIM=1` only on child processes. The Android
CLI may fetch its simulator runtime on first use. To provision it before a
test run, invoke `ANDROID_CLI_APKSIM=1 android --no-metrics apksim -- version`
as the same user.

## Usage

```ts
import {ApkSim} from '@appium/apksim';

const sim = await ApkSim.create({
  androidCli: '/opt/android-cli/android', // Defaults to android on PATH
  instance: 'smoke',
});
console.log(await sim.getCliVersion(), await sim.getVersion());

await sim.install('/fixtures/app-debug.apk');
await sim.install('/fixtures/app-debug-androidTest.apk');
console.log(await sim.listPackages());

const app = await sim.startApp({appPackage: 'org.example', appActivity: '.MainActivity'});
try {
  // Wait for the app to become ready, then interact with it.
} finally {
  await app.stop();
}

const run = await sim.startInstrumentation({
  component: 'org.example.test/androidx.test.runner.AndroidJUnitRunner',
  extras: {disableAnalytics: 'true'},
  timeoutSeconds: 120,
  onStdoutLine: (line) => console.log(line),
  onStderrLine: (line) => console.error(line),
});
try {
  const {code, signal} = await run.exited;
  console.log('Instrumentation exited', code ?? signal);
} finally {
  await run.stop();
}
```

See [commands and process management](docs/usage.md) for timeouts, callbacks,
process cleanup, [errors](docs/usage.md#errors) and [running tests](docs/usage.md#tests).

## License

Apache-2.0
