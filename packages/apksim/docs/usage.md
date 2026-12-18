# Commands and process management

Use `ApkSim.isSupportedPlatform()` for a synchronous host check. Each `create()`
resolves the CLI and checks whether `help am` advertises instrumentation.
Reuse the instance to avoid repeating this check. The low-level `exec(args)`
passes the arguments after `apksim --` literally. For instance-specific
commands, place `--instance` after the command, as in
`sim.exec(['list', '--instance', sim.instance, '--json'])`.

Short commands, including the initial check, default to a 120,000 ms timeout
and an 8 MiB limit across both output streams. Increase `execTimeout` for a
slow first download. Short commands wait for process group cleanup before
returning, which can extend the total time beyond the configured timeout.

## App launches

Use `await sim.startApp({app: '/fixtures/demo.apk'})` to install and launch
a local APK, or `await sim.startApp({appPackage: 'org.example'})` to run an
installed package. Supply exactly one target. Set `appActivity` to select an
activity and `profile` to select a simulator profile. The CLI keeps app data.
The promise resolves when the launcher starts. Check app readiness separately
and call `await run.stop()` in a finally block.

Android CLI 1.1.17205650 on Linux x64 accepted `--timeout 8` with both
`apksim -- <apk>` and `apksim -- run <package>`. With `timeoutSeconds: 8`,
the test activity opened in both cases and `await run.exited` reported
exit code 124 when the CLI timeout expired. Allow extra time for startup.

## Instrumentation

Use `startInstrumentation()` with a runner component. If the runner exposes a
server, check its readiness endpoint before sending requests. Inspect test
output separately from the CLI exit code.

## Process management

Both launch methods accept `timeoutSeconds` and a trusted `env` map of child
environment overrides. The wrapper always sets `ANDROID_CLI_APKSIM=1`.
Never build `env` from client input, including Appium capabilities.
Variables such as `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `PATH`, `NODE_OPTIONS`
and `JAVA_TOOL_OPTIONS` can allow arbitrary code execution as the user running
the CLI. Use only trusted profile paths.

- `startApp()` resolves when the CLI process starts. Monitor `run.exited`
  immediately for early failures, including unsupported commands or flags.
  `ApkSim.create()` checks instrumentation support only. Check app readiness
  separately before interacting with it.
- Both methods run headless by default. Set `window: true` to pass `--window`.
  For APK and installed package launches, only the argument construction has
  been tested for windowed mode. The CLI 1.1.17205650 timeout check above
  did not verify `--window`.
- Supply `onStdoutLine` and `onStderrLine` at startup to receive the first lines.
  If a callback throws or rejects, the wrapper logs a warning and continues
  delivering lines. It does not wait for async callbacks to finish.
  Calls can overlap and finish out of order. During long runs, slow handlers
  can accumulate unlimited pending promises. Keep handlers fast or use a
  bounded queue for slower work.
  Both methods stream output without a size limit. Emit newline-terminated lines.
- `run.process` exposes only the launcher's original `pid` and live `isRunning`
  status. Use `run.stop()` for cleanup. Repeated stops
  share one cleanup attempt. The wrapper uses `teen_process.SubProcess`
  to launch the CLI and stream output. Its `stop()` signals only the launcher,
  so `run.stop()` signals the whole process group. If the launcher exits first,
  cleanup starts automatically. A failure to signal the group is logged and remains available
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

The [functional CI workflow](../../../.github/workflows/apksim-functional-test.yml)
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
