# Disposable native devices

Run the [workspace setup](README.md) from a trusted checkout. Use one device per
workspace. For concurrent iOS and Android sessions use separate worktrees. Check
`pnpm wm env status` before starting and leave an existing session alone.

## Native CI

[Native Atlas smoke tests](../../.github/workflows/native-atlas.yml) covers
`sign-in`, `sign-up` and `native-recovery` on Android and iOS. These are the
three catalog journeys that use the anonymous fixture on both platforms. They
stop before submitting credentials, sending email or changing servers.

The workflow collects relevant merges for one minute. A later push replaces
the waiting batch and leaves active captures running. The next batch compares
its committed tree with the last successful `develop` batch, covering changes
from skipped or failed runs. The planner uses the same source mappings as
the Atlas PR comment. It skips platforms with no affected journeys. Changes
to shared app controls, unclassified mobile code and native tooling can select
the full suite. API-only changes are covered by the overnight run.

Preview a batch from a clean checkout with the root Node version and dependencies.

```sh
node scripts/qa/native-plan.mjs --base "$(git rev-parse origin/develop)"
node scripts/qa/native-plan.mjs
```

The second command shows the full signed-out sweep. This runs daily at 03:41 UTC,
on manual dispatch and in ready same-repository PRs changing the pipeline.
An unavailable baseline also selects the full sweep.

Each hosted runner builds a local app from the checked-out revision with telemetry
disabled in a disposable copy. It starts the real API on loopback port 3001 and
uses a new synthetic database. Android runs on Linux with KVM and Docker. The iOS
simulator runs on macOS with [native PostgreSQL](README.md#choosing-a-database).
The Actions log shows the current stage. Both the log and job summary report
verified screen counts and any failed stage. When a step fails, they also name
the known screen that showed instead and how long the step took. On the first
step that time includes starting the app. `scripts/qa/native-screen.mjs` holds
the fixed names. Text from the device is never printed. Screenshots, accessibility trees
and raw capture logs stay on the runner. Only the journey names and these fixed reasons
leave it, for [the failure issue](README.md#the-failure-issue). These checks do not publish or refresh
the shared native baseline, or exercise authenticated journeys.

On iOS, the runtime download starts alongside workspace setup. Once the
shared libraries are built, Node 24 exports the current app in a private
directory while the job installs PostgreSQL, Atlas and Maestro. The runner
checks the exact runtime before querying Xcode. The export never touches
the native cache. After cache lookup and authentication, the foreground
step checks the export's revision, bytecode and asset inventory before
signing a reused build or compiling a fresh one. An incomplete or stale
export stops the job. The summary shows how long the export took and how
much of it the job still had to wait for after setup.

Database migrations and seeding finish before booting the simulator. The signed-out
journeys share one Atlas capture and driver session. Trazo clears the app
for each flow. A successful batch must match every requested journey,
screen and landmark in order. On failure, only a matching, completed
Trazo run in this job's private store can identify failed flows. An
ambiguous result becomes a setup failure. No partial batch earns credit.
Android retains its per-journey emulator route checks.

On iOS, installation and the check for the installed app share one retry
on timeout. After five seconds the launcher rechecks simulator ownership
and repeats only the operation that timed out. A failed lookup never
reinstalls the app. A rejected build stops setup immediately.

Simulator discovery and driver startup share one retry before the
first capture. A failed discovery, a driver timeout or a connection failure
triggers a fresh ownership check on the same simulator. The flows wait up
to 30 seconds for the expected controls after opening a link or changing
registration screens. All screen assertions still run. A failed journey
is never replayed automatically.

### Runner availability and reliability

The GitHub run summary shows the last 20 reported device batches on
`develop`. The target is 19 passes out of 20. A batch passes when every
selected platform succeeds. A Mac that GitHub could not assign counts
against reliability and is listed separately. It leaves existing setup
incidents open. Empty plans and superseded runs without a device result
are excluded. Rerunning the current batch replaces its result.

[Runner recovery](../../.github/workflows/native-runner.yml) can request
one more Mac on the first attempt of the latest `develop` run for each
trigger. GitHub must report a hosted allocation failure with no runner and
zero steps, and the other jobs must have passed or skipped. The workflow
uses only trusted default-branch code and job metadata. It requests the
unstarted iOS job and its dependents. Newer pushes already cover changes
since the last successful batch. PRs and failed captures are ineligible.

### Build reuse

Only trusted `develop` runs can save and restore encrypted simulator builds.
The key in `scripts/qa/native-key.mjs` covers the toolchain, native inputs,
assets and dependency manifests. Bump the workflow cache version when changing
SDK or NDK pins. With caching enabled, iOS retries a failed toolchain lookup
once while Xcode finishes indexing the simulator SDK. If the job cannot
identify the toolchain, it records a warning in the summary, compiles from
source and skips both cache reads and writes.

Each run exports the current revision's JS bundle, checks the
Hermes bytecode version and compares resolved assets by path and content.
Runtime translation files under `src/lib/i18n/resources` ship in the new
bundle. Permission text under `src/lib/i18n/native` requires a fresh build.
Compatible bases receive the new bundle and a fresh test signature. A missing,
incompatible or unauthenticated entry triggers compilation. Only successful
checks can populate the cache. PRs compile a private base, exercise rebundling
on that same runner and test the refreshed app.

The dedicated Actions secret `WM_NATIVE_QA_CACHE_KEY` is 32 random bytes encoded
as lowercase hex. Missing secrets disable cross-run reuse. Rotation invalidates
old entries. Only the encrypted app and asset manifest go into this cache.
Use **Run workflow** on `develop` with **cold** enabled to force a fresh build.
Devices, databases and accounts are disposable even on a cache hit.
A successful save step can hide a refused cache reservation. After sealing
a fresh build, the job checks the exact key without downloading it. If the
entry is still missing after five seconds, the log and job summary warn
that the next run may recompile. Check Actions cache usage and the save log.

The hosted Mac uses the current Xcode SDK for the build and installs the iOS
18.5 runtime for the simulator. The iOS 26.5 simulator timed out starting the
driver on hosted Macs. If the installed app, device discovery or Maestro
version probe is slow, the job waits 15, 30 and 45 seconds between live
doctor checks. Each wait rechecks the lease.

Maestro 2.14 reinstalls XCTest for a new client. On signed-out iOS CI runs,
a process-local hook in `scripts/qa/native-ios.mjs` opens the driver once
inside Trazo 0.3.3. It reads the leased simulator's home screen with
`inspect_screen` before the first launch, checks the lease again and hands
the same session to the flows. The probe has ten minutes for driver startup.
A transient failure closes the session before the one allowed reconnect.
Ordinary tool calls keep their five-minute limit. A missing probe, changed
lease or incompatible provider stops verification. Recheck the hook when
upgrading Trazo or Maestro.

The job summary separates Atlas preparation, driver startup and the flows.
Only durations and a retry indicator leave the driver probe. Its screen tree
is discarded and never counts as a capture.

## Local prerequisites

- On macOS, select Xcode with an installed iOS simulator runtime. The launcher
  chooses the newest available runtime that supports an iPhone. To select a
  particular installed runtime, set `WM_QA_IOS_RUNTIME=18.5` on `pnpm wm env up`.
  An unavailable version fails before creating a simulator.
- For Android, set `ANDROID_HOME` to a local SDK with the emulator, platform
  tools, command line tools and a phone image. Install Java for `avdmanager`.
  On Apple Silicon the launcher prefers the installed API 33 Google APIs
  arm64 image for capture stability. Otherwise it uses the newest installed
  numeric API with a `google_apis`, `google_apis_playstore` or `default` image
  for the host ABI (`arm64-v8a` or `x86_64`). It creates a headless Pixel 6
  AVD with snapshots disabled. Check `device.image` in the returned status.
- Use a local test build of `money.wonder.app` compiled for that simulator or
  emulator. The launcher can install a supplied build. Omit `--app` for a bare
  device. It leaves build compilation and Metro startup to the developer.

On Apple Silicon, install **Google APIs ARM 64 v8a System Image** for Android 13
(API 33) in SDK Manager. The SDK package is
`system-images;android-33;google_apis;arm64-v8a`. In local tests the API 35 and
36 guests lost their reverse ports during raw screenshot transfers even with
Maestro closed. API 33 kept both routes at the original 1080 × 2400 resolution.
The launcher never installs packages or changes an existing AVD.

For version-specific checks, set `WM_QA_ANDROID_IMAGE` on one launch. An
explicit selection takes priority, including when API 33 is installed.

```sh
WM_QA_ANDROID_IMAGE='system-images;android-35;google_apis;arm64-v8a' \
  pnpm wm env up --api-only --fixture anon --device android
```

Use the exact SDK package ID, including the host ABI. Quote it so the shell
preserves the semicolons. An empty, unavailable or incompatible selection
fails before AVD creation. Omit the variable for the host default above.
Run `pnpm wm env down` before switching images.

On iOS, a local build can use the lease's exact loopback origin. For that
workflow start with `--device ios` and omit `--app`. Use the returned `api`
as `EXPO_PUBLIC_API_BASE_URL` and set `EXPO_PUBLIC_APP_ENV=local` when
bundling. Keep Xcode's simulator signing enabled so Secure Store can use
the keychain. Check the same lease and UDID in `status`, then install with
`xcrun simctl install "$UDID" "$IOS_APP"`. Rebundle when the API port changes.
The `appInstalled` flag only records installations made by the launcher.

## Run a signed-out check

Set `IOS_APP` to a simulator `.app` directory or `ANDROID_APK` to an emulator
`.apk` file. Choose **one** startup command in the checkout.

```sh
pnpm wm env up --api-only --fixture anon --device ios --app "$IOS_APP"
pnpm wm env up --api-only --fixture anon --device android --app "$ANDROID_APK"
```

Check `device.id`, `device.platform` and `api` in the returned status. Point the
test app at this API with “Use a different server” or the build's local API
configuration. On Android use a bundled local build that permits HTTP to
`127.0.0.1` and points to `http://127.0.0.1:3001`. The launcher maps both
that **emulator** port and the dynamic API port to the lease's loopback API.
It never binds port 3001 on the host. Do not use `10.0.2.2:3001` or assume
that port 3001 on the Mac belongs to your stack. A signed-out capture clears
app state, including any previously selected Expo development server. Follow
[the native setup guide](../../.atlas/SETUP.md#capture-and-finish) for Metro,
language and theme. Verify the app starts signed out. For authenticated journeys
prepare and check the synthetic account on this device separately. The
private `nativeLoginFile` returned for a signed-in device lease contains
the current account's credentials. Never print it, include it in a flow,
or take a screenshot of the password. Reauthenticate after reset.

Set `PLATFORM` to `ios` or `android` for the device above. The capture command
uses the workspace's device ID and runs live Atlas doctor before capture.

```sh
pnpm wm env status
pnpm wm env capture --journey sign-in --profile "$PLATFORM"
pnpm wm env down
```

Run `down` even if capture fails. Close any interactive Atlas session first.
To start with fresh app data, use `down` and a new `up`. A database reset
preserves the device.

## Local owner sign-in

Use the synthetic `owner` household for Home (`overview`), Accounts
(`cash-accounts`) and Transactions (`ledger`). This is local preparation
only. Keep the CI sweep signed out while it gathers reliability data.

Start with a clean, warm checkout, an unused workspace and the SDK for the
selected platform. Choose **one** build. Run the build command from the repo
root with Node 24. It copies the committed mobile app into a temporary Expo
project, disables telemetry and bundles a local-only entry point. The output
is a disposable app outside the repository. Never publish or cache it.

```sh
# iOS on Apple Silicon. Choose a free port, the same one in both commands.
APP=$(bash scripts/qa/owner-build.sh ios 47392)
# Return to Node 26 for the workspace CLI.
pnpm wm env up --api-only --fixture owner --device ios --app "$APP" --api-port 47392 --postgres native
```

```sh
# Android. Port 3001 belongs to the emulator. The host API port is dynamic.
APP=$(bash scripts/qa/owner-build.sh android 3001)
# Return to Node 26 for the workspace CLI.
pnpm wm env up --api-only --fixture owner --device android --app "$APP"
```

Confirm the lease, device, app and API with `pnpm wm env status`. Then run
`pnpm wm env sign-in`. The supervisor sends a short-lived sign-in request
through the leased app's private cache. Android requires the disposable
debuggable APK with `run-as`. The app deletes the request, signs in through
Better Auth and checks the stored session against the seeded account at
key 7. A successful command returns `ownerSignedIn: true` and reopens the
ordinary app. Confirm Home on the device before capture. The result is a
point-in-time check. Sign in again after a database reset.

Set `PLATFORM` to `ios` or `android` and check each capture in Trazo.

```sh
pnpm wm env capture --profile "$PLATFORM" --journey overview
pnpm wm env capture --profile "$PLATFORM" --journey cash-accounts
pnpm wm env capture --profile "$PLATFORM" --journey ledger
pnpm wm env down
```

On failure, check the device, local build and API origin, and stop your
lease with `pnpm wm env down`. Remove your disposable build after use.
Keep credentials, requests, screenshots and UI trees out of Git and logs.

## Two-factor verification

Start a new device lease as above with `--fixture mfa`. The supervisor enrolls
the new account through Better Auth, closes its enrollment session and checks
that a fresh sign-in stops at a TOTP challenge. Enrollment codes and backup
codes stay out of the lease files. Reset enrolls again on a fresh database.

Sign in on the leased device with its `nativeLoginFile` credentials. Verify
the local server first. Leave the authenticator challenge in the foreground
with **Use a backup code** visible. Do not enter a code. Close the interactive
Atlas session, then run

```sh
pnpm wm env capture --journey native-verification --profile "$PLATFORM"
pnpm wm env down
```

The managed capture preserves the open challenge on this device. If it has
expired, start a new sign-in before capturing.

## Native household join

Use a fresh disposable build checkout and device for each acceptance. Choose
one setup command and omit the worker. Use `ios` or `android` for `PLATFORM`.

```sh
pnpm wm env up --api-only --fixture joinios --device ios
pnpm wm env up --api-only --fixture joinandroid --device android
```

In the disposable build checkout only, save this as `apps/mobile/qa-entry.js`
and use it as the bundle entry in place of `expo-router/entry`.

```js
require('../../scripts/qa/fixtures/join.cjs')(
  require('expo-file-system'),
  require('./src/lib/auth/join-invite-token-store'),
  {
    mode: process.env.EXPO_PUBLIC_APP_ENV,
    origin:
      require('expo-secure-store').getItem('wondermoney.serverUrl') ?? process.env.EXPO_PUBLIC_API_BASE_URL,
    platform: require('react-native').Platform.OS,
  },
)
require('expo-router/entry')
```

Set `EXPO_PUBLIC_APP_ENV=local`. Use the exact lease API origin on iOS and
`http://127.0.0.1:3001` on Android. Android requires a debuggable build with
`run-as` access to the app's private cache. Install on the verified device,
sign in with its private `nativeLoginFile` and confirm Home. Keep the server
selection on this QA stack for the entire check. Stop the app.

Close any previous interactive Atlas session. Run `pnpm wm env invite` once.
The supervisor stages the pending invitation in the app's private cache.
Launch the app directly on the leased device. On iOS use
`xcrun simctl launch "$UDID" money.wonder.app`. On Android use
`adb -s "$SERIAL" shell am start -n money.wonder.app/.MainActivity`.
The test entry removes the file and hands the token to the in-memory store.

Wait for Home, then attach with `atlas device --ios "$UDID" -- snapshot`
(use `--android "$SERIAL"` on Android). Do not use `atlas device -- open`
for this flow. Closing a session that launched the app can terminate it
and lose the one-use invitation or guide. Open the token-free route on
the same device with the matching command. Keep the confirmation and
login screens out of evidence.

```sh
xcrun simctl openurl "$UDID" wondermoney:///settings/household/join
adb -s "$SERIAL" shell am start -a android.intent.action.VIEW -d wondermoney:///settings/household/join money.wonder.app
```

**Join changes membership.** Check the loopback server, generated invitee
and viewer role before tapping Join once. This leaves the synthetic user's
empty household and joins the other accountless test household. Leave the
guide open with **View members** and **Skip** visible. Detach with a plain
`atlas device --ios "$UDID" -- close` or `atlas device --android "$SERIAL" -- close`,
leaving the app running. Then run

```sh
pnpm wm env capture --journey household-join --profile "$PLATFORM"
pnpm wm env down
```

Capture preserves the foreground sheet. If it closes or acceptance fails,
check the result and use a fresh lease for another attempt. Always run
`down` and discard the private build. Never publish it.

## Home visits

Use a fresh device with `--fixture returning` for `return-review` or
`--fixture weekly` for `weekly-review`. The app stores the previous visit in
SecureStore. A browser storage file cannot prepare a native visit.

In the disposable build checkout only, save this as `apps/mobile/qa-entry.js`
and use it as the Expo bundle entry in place of `expo-router/entry`.

```js
require('../../scripts/qa/fixtures/visit.cjs')(require('expo-secure-store'), {
  mode: process.env.EXPO_PUBLIC_APP_ENV,
  origin: process.env.EXPO_PUBLIC_API_BASE_URL,
  fixture: process.env.EXPO_PUBLIC_QA_VISIT,
})
require('expo-router/entry')
```

Set `EXPO_PUBLIC_APP_ENV=local` and `EXPO_PUBLIC_QA_VISIT` to the lease fixture
at build time. Use the same loopback URL as the installed app. Sign in once
and wait on Home for the first visit to be recorded. Close the interactive
session and run the matching capture. The next launch prepares that existing
visit once, dismisses the setup checklist and leaves the original scope intact.
A 31-day absence shows “Pick up where you left off.” A one-minute absence
can show “Weekly check-in.” Use a new device to repeat the test.

## Weekly reminder offer

Use a **disposable build checkout** with the same revision as the QA workspace.
In that copy only, append this line to `apps/mobile/metro.config.js` after the
existing export. Discard the build and copy when done. Never publish this build.

```js
require('../../scripts/qa/fixtures/reminder-metro.cjs')(module.exports)
```

Set `WM_QA_MOCK_NOTIFICATION_DEVICE=1`, `EXPO_PUBLIC_APP_ENV=local` and the
loopback `EXPO_PUBLIC_API_BASE_URL` for the device as described above. Make a
fresh bundle. Only the reminder's device check and notification provider are
simulated. The provider starts with permission undetermined and grants it when
requested. The app still has to register with the local API and enable reminders.

Start a `review-offer` lease with the test device and no delivery worker.
Sign in on the device. Home claims the prompt the first time it appears.
Leave Home open and close the interactive Atlas session. Run

```sh
pnpm wm env capture --journey weekly-reminder-offer --profile "$PLATFORM"
pnpm wm env down
```

Check that reminders are enabled for this phone and email remains on.
This tests the in-app choice. Real permission prompts and delivery require
an authorized physical device and a separate test.

## Ownership and recovery

The lease records a random owner before boot and saves the assigned device ID.
iOS checks the generated name alongside the UDID. An interrupted create with
no saved UDID can be recovered only by a unique match for that owner's name.
Android keeps its private AVD and port reservation in `~/.wondermoney/qa/`.
It probes both console and adb ports and rechecks the generated AVD name before
sending commands. A saved PID can delay cleanup while a process exits. It is
never used to terminate a process.

Android can lose its API mappings when adb reconnects. Reset and capture
check the mappings on the verified emulator. Capture warns when it restores
a missing route before or after live doctor. After doctor and after capture,
if adb reports the emulator offline, still authorizing or its exact serial
missing, the launcher rechecks the lease and routes up to three more times
with three seconds of total delay. An unauthorized device, ownership
mismatch or conflicting route fails immediately.
If a route disappeared while Trazo was running, the final check restores it
and fails the command even if screenshots were recorded. Status is read-only.
After a transport failure, check the device, the app state and any writes
before another capture. No journey is replayed automatically.

If the supervisor dies, run `pnpm wm env down` from the same checkout with the
same SDK available. If ownership checks fail, preserve the lease and inspect
the reported mismatch before retrying. Never stop an emulator by port alone,
restart the shared adb server or delete another workspace's simulator.

Run `node --test scripts/qa/devices.test.mjs scripts/qa/mobile.test.mjs` for
offline tests with simulated SDK commands. For a live lifecycle check, omit
`--app`, verify the device in `status`, then run `down` and confirm `status`
reports `stopped`.

To check the Android transport without Maestro or an app, use a fresh bare
lease. Set `SERIAL` to the verified `device.id` and run these read-only checks
before `down`. Both route lists should show the same API mappings. Check the
byte counts for truncated frames. A stock 1080 × 2400 Pixel 6 on API 36
returned 10,368,016 bytes per raw frame.

```sh
ADB="$ANDROID_HOME/platform-tools/adb"
"$ADB" -s "$SERIAL" reverse --list
for frame in 1 2 3 4 5 6; do
  "$ADB" -s "$SERIAL" exec-out screencap | wc -c
done
"$ADB" -s "$SERIAL" reverse --list
```
