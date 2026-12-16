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

Use `ApkSim.isSupportedPlatform()` for a synchronous host check. Each `create()`
resolves the CLI and checks whether `help am` advertises instrumentation.
Reuse the instance to avoid repeating this check. The low-level `apksimExec(args)`
passes the arguments after `apksim --` literally. For instance-specific
commands, place `--instance` after the command, as in
`sim.apksimExec(['list', '--instance', sim.instance, '--json'])`.

Short commands, including the initial check, default to a 120,000 ms timeout
and an 8 MiB limit across both output streams. Increase `execTimeout` for a
slow first download. Short commands wait for process group cleanup before
returning, which can extend the total time beyond the configured timeout.

### Instrumentation

- Runs start headless unless `window: true` is set. Check the server's
  readiness endpoint before sending requests. Inspect test output separately
  from the CLI exit code.
- Supply `onStdoutLine` and `onStderrLine` at startup to receive the first lines.
  If a callback throws or rejects, the wrapper logs a warning and continues
  delivering lines. It does not wait for async callbacks to finish.
  Instrumentation streams output without a size limit, so runners should emit
  newline-terminated lines.
- `run.process` exposes only the launcher's original `pid` and live `isRunning`
  status. Use `run.stop()` for cleanup. Repeated stops
  share one cleanup attempt. If the launcher exits first, cleanup starts
  automatically. A failure to signal the group is logged and remains available
  to callers awaiting `run.stop()`. If Node itself crashes or is killed, the
  group can survive.

## Errors

Import `ApkSimError` from `@appium/apksim` to catch wrapper failures with
`instanceof`. The package also exports more specific errors.

| Error | When it occurs |
| --- | --- |
| `ApkSimArgumentError` | Invalid arguments or an inaccessible local APK |
| `ApkSimEnvironmentError` | Unsupported host, missing CLI or missing instrumentation support |
| `ApkSimCommandError` | Failed CLI command, installation or instrumentation process control |
| `ApkSimOutputError` | Malformed JSON or unexpected package list structure |

Wrapped errors retain the original exception in `cause`. For failed commands,
`cause` includes up to 4,096 characters from each output stream.
`ApkSimCommandError` exposes `command` and, when available, `exitCode`.
An install can report failure on stdout or stderr even with exit code zero.
Once instrumentation has started, `run.exited` resolves with the exit code
and signal after the output streams close, including when the runner exits
unsuccessfully.

## Tests

From the monorepo root, run `npm run build -w @appium/apksim` and
`npm test -w @appium/apksim`. Unit tests use mocks and a local CLI fixture.

The [functional CI workflow](../../.github/workflows/apksim-functional-test.yml)
builds the Compose Playground app and its test APK on Linux x64. It checks
that the real Android CLI installs both APKs and reports the start of a test.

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
