# @appium/apksim

Run the experimental Google Android CLI APK simulator from Node.js. Each
`ApkSim` object selects a named local instance for package management and
instrumentation. The caller owns the test APK, its signing configuration and
any protocol spoken by the running instrumentation.

## Requirements

- Linux x64 or macOS arm64. On native Windows, `ApkSim.create()` throws
  `ApkSimEnvironmentError` before looking up the CLI. Run both Node.js and
  Android CLI inside x64 Linux under WSL 2 and keep the simulator's home
  directory on the Linux filesystem.
- A trusted Android CLI with `apksim am instrument` support. The integration
  test used CLI 1.1.17205650 on Linux x64 under WSL 2.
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

Use `ApkSim.isSupportedPlatform()` for a synchronous host check.
`create()` resolves the CLI and checks its instrumentation help. Set
`execTimeout` in milliseconds to override the 120,000 ms timeout for each
short-lived command. A timeout starts cleanup, so rejection can occur later
than the configured deadline. The wrapper gives the process group one second
to stop after SIGTERM, then sends SIGKILL and checks for up to one more second.
If a separate group inherited the output pipes, the wrapper closes its end
one second after the CLI exits. The low-level `apksimExec(args)` takes literal arguments
after `apksim --`, including any required instance flags.

Instrumentation starts headless unless `window: true` is set. The start
promise signals process launch. For a server, check its own readiness endpoint
before sending requests. For a test suite, inspect runner output for test
failures separately from the CLI exit code. `stop()` may be called repeatedly.
It targets the launched process group and preserves installed packages and data.
If the launcher exits first, the wrapper also stops remaining group members.
Pass `onStdoutLine` and `onStderrLine` at startup to receive the first lines.
Listeners added to `run.process` later receive only subsequent events.

## Errors

Import `ApkSimError` from `@appium/apksim` to catch wrapper failures with
`instanceof`. The package also exports more specific errors.

| Error | When it occurs |
| --- | --- |
| `ApkSimArgumentError` | Invalid arguments or an inaccessible local APK |
| `ApkSimEnvironmentError` | Unsupported host, missing CLI or missing instrumentation support |
| `ApkSimCommandError` | Failed CLI command, installation or instrumentation process control |
| `ApkSimOutputError` | Malformed JSON or unexpected package list structure |

Wrapped errors retain the original exception in `cause`. For a nonzero
exit or timeout, `cause` contains the command result with stdout and stderr. An
`ApkSimCommandError` exposes `command` and, when available, `exitCode`.
An install can report failure even with exit code zero. Once instrumentation
has started, `run.exited` resolves with the exit code and signal after the
output streams close, including when the runner exits unsuccessfully.

## Tests

From the monorepo root, run `npm run build -w @appium/apksim` and
`npm test -w @appium/apksim`. Unit tests use mocks and a local CLI fixture.

The optional functional test installs an app and its matching instrumentation
APK. Supply a dedicated instance and a runner that emits the AndroidJUnitRunner
test-start status. The test leaves the installed packages in that instance.

```sh
ANDROID_CLI=/opt/android-cli/android \
APKSIM_INSTANCE=smoke \
APKSIM_APP=/fixtures/app-debug.apk \
APKSIM_TEST_APP=/fixtures/app-debug-androidTest.apk \
APKSIM_RUNNER=org.example.test/androidx.test.runner.AndroidJUnitRunner \
npm run test:e2e -w @appium/apksim
```

## License

Apache-2.0
