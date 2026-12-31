#!/usr/bin/env bash
# Build a disposable, bundled app for one CI emulator or simulator. Never publish it.
set -euo pipefail

if [[ $# != 1 || ( $1 != android && $1 != ios ) ]]; then
  echo "Usage: $0 android|ios" >&2
  exit 2
fi
if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted ||
      ${GITHUB_WORKSPACE:-} != "$PWD" || ${RUNNER_TEMP:-} != /* || ${GITHUB_OUTPUT:-} != /* ||
      $RUNNER_TEMP == "$PWD" || $RUNNER_TEMP == "$PWD"/* ]]; then
  echo "Run from the root of a disposable GitHub-hosted checkout." >&2
  exit 1
fi
case "$1:${RUNNER_OS:-}:${RUNNER_ARCH:-}" in
  android:Linux:X64) product=WonderMoney.apk ;;
  ios:macOS:ARM64) product=WonderMoney.app ;;
  *) echo "Use a Linux x64 runner for Android or an Apple Silicon runner for iOS." >&2; exit 1 ;;
esac
git diff --exit-code --quiet HEAD --

export NODE_ENV=production EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1
export EXPO_PUBLIC_APP_ENV=local EXPO_PUBLIC_API_BASE_URL=http://127.0.0.1:3001
export EXPO_PUBLIC_POSTHOG_KEY=phc_local_qa SENTRY_DISABLE_AUTO_UPLOAD=true
export SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD=true COCOAPODS_DISABLE_STATS=true
unset EXPO_TOKEN SENTRY_AUTH_TOKEN WONDERMONEY_EXPO_OWNER WONDERMONEY_EAS_PROJECT_ID \
  WONDERMONEY_GOOGLE_SERVICES_FILE WONDERMONEY_PASSKEY_DOMAINS

output=$(mktemp -d "$RUNNER_TEMP/wm-qa-app.XXXXXXXX")
(
  # Keep the monorepo's hoisted modules and shared package links. Expo may
  # rewrite package.json and generate native folders, so give it a fresh copy.
  scratch=$(mktemp -d "$PWD/apps/mobile-qa.XXXXXXXX")
  trap 'rm -rf "$scratch"' EXIT
  git archive HEAD:apps/mobile | tar -xf - -C "$scratch"
  ln -s "$PWD/apps/mobile/node_modules" "$scratch/node_modules"
  cd "$scratch"

  # Local builds normally enable both SDKs. Disable their common gate in the
  # copy only. Stop if startup changes instead of risking live telemetry.
  node <<'NODE'
const { readFileSync, writeFileSync } = require('node:fs')
const pkg = require('./package.json')
pkg.name = '@wondermoney/mobile-qa'
writeFileSync('package.json', JSON.stringify(pkg))
const path = 'src/app/_layout.tsx'
const source = readFileSync(path, 'utf8')
const gate = "const telemetryAllowed = liveDependencies.status === 'available' && liveDependencies.dependencies.usesDefaultServer"
if (!source.split('\n').includes(gate) || source.split('config: telemetryAllowed &&').length !== 3)
  throw Error('Review the QA build telemetry gate before bundling')
writeFileSync(path, source.replace(gate, 'const telemetryAllowed = false'))
NODE
  node "$(node -p "require.resolve('expo/bin/cli')")" prebuild --no-install --platform "$1"

  if [[ $1 == android ]]; then
    cd android
    # The release variant needs HTTP over adb reverse, only on loopback.
    mkdir -p app/src/release/res/xml
    cat > app/src/release/AndroidManifest.xml <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:networkSecurityConfig="@xml/qa_network_security" />
</manifest>
XML
    cat > app/src/release/res/xml/qa_network_security.xml <<'XML'
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
  </domain-config>
</network-security-config>
XML
    # Override the app's ARM-only Gradle default for the CI emulator.
    ./gradlew --no-daemon :app:assembleRelease -PreactNativeArchitectures=x86_64
    apk=app/build/outputs/apk/release/app-release.apk
    unzip -Z1 "$apk" | grep -Fx 'assets/index.android.bundle' >/dev/null
    unzip -Z1 "$apk" | grep -Fx 'lib/x86_64/libreactnative.so' >/dev/null
    mv "$apk" "$output/$product"
  else
    cd ios
    pod install
    # Ad hoc simulator signing keeps Secure Store available without a team.
    xcodebuild -quiet -workspace WonderMoney.xcworkspace -scheme WonderMoney \
      -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
      -derivedDataPath "$scratch/DerivedData" ARCHS=arm64 CODE_SIGN_IDENTITY=- build
    app="$scratch/DerivedData/Build/Products/Release-iphonesimulator/$product"
    test -s "$app/main.jsbundle"
    xcrun lipo "$app/WonderMoney" -verify_arch arm64
    mv "$app" "$output/$product"
  fi
)
git diff --exit-code --quiet HEAD --
echo "app=$output/$product" >> "$GITHUB_OUTPUT"
