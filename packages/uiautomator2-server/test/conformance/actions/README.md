# Run the accepted Actions corpus against UiAutomator2 Server

This opt-in Node.js script compares the direct device server's HTTP status and specified
response fields with 53 accepted WebDriver Actions command vectors from Appium. The
selection and idle setup follow the [pinned driver-suite review][suite]. Use Node.js 22
or newer. The runner uses Node.js built-ins and the separately pinned Appium corpus
reader.

The target is a dedicated, disposable Android emulator with a completed boot, unlocked
launcher and no prompts. Keep the emulator idle during the run. The vectors can inject
keys or scroll the foreground app.

## Provision the accepted data

Export the [standalone reader][reader] from a local Appium repository that has the
pinned commit. Use a new export directory.

```sh
actions_tmp="$(mktemp -d)"
export APPIUM_ACTIONS_READER="$actions_tmp/consumer.mjs"
export APPIUM_ACTIONS_EXPORT="$actions_tmp/actions"
git -C /path/to/appium show 99de91ae6051a5546f73623aab42156e199dbea0:packages/driver-conformance/scripts/consumer.mjs > "$APPIUM_ACTIONS_READER"
node test/conformance/actions/run.mjs --fetch
```

Only `--fetch` contacts GitHub. It requires Git and tar, and retrieves the data at the
[distribution commit][distribution]. Alternatively point both variables at existing local
copies. Run these commands from `packages/uiautomator2-server` to verify the export and
see the exact case IDs.

```sh
node test/conformance/actions/run.mjs --verify
node test/conformance/actions/run.mjs --list
```

Every invocation checks the SHA-256 hashes of the [lock](actions.lock.json) and reader,
then uses those exact reader bytes to verify the export manifest, separately hashed
review ledger, acceptance chain and record references. An offline invocation verifies
those bytes and records. The receipt and Git history of an offline copy are outside these
checks.

With the same local copies, run the host-side regression test against a temporary
loopback HTTP fixture. It checks preflight, raw scalar JSON, and session cleanup.

```sh
node --test test/conformance/actions/check-runner.mjs
```

## Run a single case

Build the server and instrumentation APKs for this checkout, then install both on the
disposable emulator. The [server README][server] lists the Gradle tasks. Use a local ADB
server with its default loopback binding and a free host port. This example uses API 36
on emulator-5584 with host port 8479.

```sh
export APPIUM_ACTIONS_UDID=emulator-5584
export APPIUM_ACTIONS_URL=http://127.0.0.1:8479
./gradlew assembleServerDebug assembleServerDebugAndroidTest
server_version="$(node -p "require('./package.json').version")"
adb -s "$APPIUM_ACTIONS_UDID" install -r -t \
  "app/build/outputs/apk/server/debug/appium-uiautomator2-server-v${server_version}.apk"
adb -s "$APPIUM_ACTIONS_UDID" install -r -t \
  app/build/outputs/apk/androidTest/server/debug/appium-uiautomator2-server-debug-androidTest.apk
adb -s "$APPIUM_ACTIONS_UDID" forward --no-rebind tcp:8479 tcp:6790
adb -s "$APPIUM_ACTIONS_UDID" shell am instrument -w \
  io.appium.uiautomator2.server.test/androidx.test.runner.AndroidJUnitRunner
```

Keep the instrumentation command running. In a second terminal from the package root,
set the same reader, export and URL variables and run an exact ID after instrumentation
has started.

```sh
node test/conformance/actions/run.mjs T-K-008
```

The script accepts plain HTTP at an IPv4 loopback URL. It verifies the server's
status, build metadata and `supportsActionsPointerPolicy` flag and checks that
`GET /sessions` returns an empty list. It creates one native session with
`appium:useNativePointerTypes` set to `false`. Every vector uses its original JSON
bodies. After replay, the script attempts Release Actions and Delete Session.
Delete Session stops the HTTP server and ends that instrumentation invocation.

## Run the 53 cases serially

Leave the loopback forward in place and start with instrumentation stopped. Set
`APPIUM_ACTIONS_START` to an absolute path to an executable that starts the
instrumentation in the background and returns promptly. The runner calls it with
the vector ID after verifying the data and confirming the forward has no responsive
server. The hook should wait for its previous instrumentation command to exit.
Redirect the background command's stdin, stdout and stderr so the hook can return.

For example, save this as `$actions_tmp/start-uia2` using the same disposable emulator
as above.

```bash
#!/usr/bin/env bash
set -euo pipefail
: "${APPIUM_ACTIONS_UDID:?set a disposable emulator serial}"
: "${APPIUM_ACTIONS_INSTRUMENT_DIR:?set a fresh temporary directory}"
[[ "$APPIUM_ACTIONS_UDID" =~ ^emulator-[0-9]+$ ]]
pid_file="$APPIUM_ACTIONS_INSTRUMENT_DIR/instrument.pid"
if [[ -f "$pid_file" ]]; then
  read -r previous_pid < "$pid_file"
  remaining=100
  while kill -0 "$previous_pid" 2>/dev/null; do
    if (( remaining == 0 )); then
      echo "Previous instrumentation still running" >&2
      exit 1
    fi
    remaining=$((remaining - 1))
    sleep 0.2
  done
fi
adb -s "$APPIUM_ACTIONS_UDID" shell am instrument -w \
  io.appium.uiautomator2.server.test/androidx.test.runner.AndroidJUnitRunner \
  </dev/null >> "$APPIUM_ACTIONS_INSTRUMENT_DIR/$1.log" 2>&1 &
echo "$!" > "$pid_file"
```

```sh
chmod +x "$actions_tmp/start-uia2"
export APPIUM_ACTIONS_START="$actions_tmp/start-uia2"
export APPIUM_ACTIONS_INSTRUMENT_DIR="$(mktemp -d)"
node test/conformance/actions/run.mjs
```

The script stops after a transport, setup or cleanup error. Check the instrumentation
terminal or hook log before retrying. Stop any instrumented process left by a failure or
interruption before reusing the emulator. When done, remove this ADB forward.

```sh
adb -s "$APPIUM_ACTIONS_UDID" forward --remove tcp:8479
```

## Interpret the output

A replay exits 0 if every selected HTTP case matches, 1 for response differences after
successful cleanup, or 2 for an invocation, setup, transport or cleanup error. Response
differences stop the rest of that case's steps and allow the next case after cleanup.

This is a direct-device HTTP result. Appium's front end validates or transforms some
bodies before proxying. The runner labels T-V-001/002 for body and parameter extraction,
T-V-003/004 for the actions container, and T-V-009–011 for pointer parameters. Their
requests and expectations remain identical to the accepted export, and their direct
responses can differ from Appium's end-to-end responses.

Idle setup sends empty sequences for the declared sources. HTTP success confirms only
the response. Native applicability, source registration, held state, events and timing
require separate evidence. Observation-only cases, browser-only cases, internal algorithm
cases, and extreme input values are outside this run.

[suite]: https://github.com/appium/appium-uiautomator2-driver/tree/ed5b3003a9e3abe518231b3d095f5835ef3a9d12/test/conformance/actions
[reader]: https://github.com/appium/appium/blob/99de91ae6051a5546f73623aab42156e199dbea0/packages/driver-conformance/scripts/consumer.mjs
[distribution]: https://github.com/appium/appium/tree/d7b0d38b3d4fe444be5ee6a93882cf94f0ff4512/packages/driver-conformance/w3c/actions
[server]: ../../../README.md
