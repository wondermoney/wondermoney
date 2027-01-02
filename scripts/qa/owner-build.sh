#!/usr/bin/env bash
# Build the local owner fixture in a temporary Expo project. No credentials
# or sessions are present at build time. Never use this app for distribution.
set -euo pipefail

if [[ -n ${CI:-} || -n ${GITHUB_ACTIONS:-} || $# != 2 || ! -d apps/mobile/src ||
      ! $1 =~ ^(ios|android)$ || ! $2 =~ ^[1-9][0-9]{3,4}$ || $2 -lt 1024 || $2 -gt 65535 ||
      ( $1 == android && $2 != 3001 ) ]]; then
  echo 'Run locally at the repository root with ios <API port> or android 3001.' >&2
  exit 1
fi
if [[ $(node -p 'process.versions.node.split(".")[0]') != "$(cat apps/mobile/.nvmrc)" ]]; then
  echo 'Use the Node version from apps/mobile/.nvmrc.' >&2
  exit 1
fi

export NODE_ENV=production EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1
export EXPO_PUBLIC_APP_ENV=local EXPO_PUBLIC_API_BASE_URL="http://127.0.0.1:$2"
export EXPO_PUBLIC_POSTHOG_KEY=phc_local_qa SENTRY_DISABLE_AUTO_UPLOAD=true
export SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD=true COCOAPODS_DISABLE_STATS=true
unset EXPO_TOKEN SENTRY_AUTH_TOKEN WONDERMONEY_EXPO_OWNER WONDERMONEY_EAS_PROJECT_ID \
  WONDERMONEY_GOOGLE_SERVICES_FILE WONDERMONEY_PASSKEY_DOMAINS WONDERMONEY_APP_ATTEST_ENVIRONMENT

scratch=$(mktemp -d "$PWD/apps/mobile-qa.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
output=$(mktemp -d "${TMPDIR:-/tmp}/wm-owner-build.XXXXXXXX")
(
  git archive HEAD:apps/mobile | tar -xf - -C "$scratch"
  ln -s "$PWD/apps/mobile/node_modules" "$scratch/node_modules"
  cp scripts/qa/fixtures/owner-entry.cjs "$scratch/qa-entry.js"
  cd "$scratch"
  node <<'NODE'
const fs = require('node:fs')
const pkg = require('./package.json')
if (pkg.main !== 'expo-router/entry') throw Error('Review the mobile entry point')
pkg.name = '@wondermoney/mobile-qa'
pkg.main = './qa-entry.js'
fs.writeFileSync('package.json', JSON.stringify(pkg))
const path = 'src/app/_layout.tsx'
const source = fs.readFileSync(path, 'utf8')
const gate = "const telemetryAllowed = liveDependencies.status === 'available' && liveDependencies.dependencies.usesDefaultServer"
if (!source.split('\n').includes(gate) || source.split('config: telemetryAllowed &&').length !== 3)
  throw Error('Review telemetry before building the owner fixture')
fs.writeFileSync(path, source.replace(gate, 'const telemetryAllowed = false'))
NODE
  node "$(node -p "require.resolve('expo/bin/cli')")" prebuild --no-install --platform "$1"
  if [[ $1 == ios ]]; then
    cd ios
    pod install
    xcodebuild -quiet -workspace WonderMoney.xcworkspace -scheme WonderMoney \
      -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
      -derivedDataPath "$scratch/DerivedData" ARCHS=arm64 CODE_SIGN_IDENTITY=- build
    mv "$scratch/DerivedData/Build/Products/Release-iphonesimulator/WonderMoney.app" "$output/"
  else
    cd android
    # Keep the JS bundled. Only this disposable build needs run-as to read
    # the handoff in its private cache. HTTP is allowed on loopback alone.
    cat >> app/build.gradle <<'GRADLE'

android {
    buildTypes {
        owner {
            initWith release
            matchingFallbacks = ['release']
            debuggable true
            shrinkResources false
            minifyEnabled false
            // run-as requires a debuggable APK. Its generated C++ must
            // still match the release React Native libraries above.
            externalNativeBuild {
                cmake { cppFlags '-DNDEBUG' }
            }
        }
    }
}
GRADLE
    mkdir -p app/src/owner/res/xml
    cat > app/src/owner/AndroidManifest.xml <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:networkSecurityConfig="@xml/qa_network_security" />
</manifest>
XML
    cat > app/src/owner/res/xml/qa_network_security.xml <<'XML'
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
  </domain-config>
</network-security-config>
XML
    abi=arm64-v8a
    if [[ $(uname -m) == x86_64 ]]; then abi=x86_64; fi
    ./gradlew --no-daemon --build-cache :app:assembleOwner -PreactNativeArchitectures="$abi"
    apk=app/build/outputs/apk/owner/app-owner.apk
    unzip -Z1 "$apk" | grep -Fx 'assets/index.android.bundle' >/dev/null
    mv "$apk" "$output/WonderMoney.apk"
  fi
) >&2
printf '%s\n' "$output"/WonderMoney.*
