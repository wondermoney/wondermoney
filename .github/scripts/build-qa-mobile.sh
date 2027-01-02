#!/usr/bin/env bash
# Build a disposable, bundled app for one CI emulator or simulator. Never publish it.
set -euo pipefail

if ! { [[ $# == 1 && ( $1 == android || $1 == ios ) ]] ||
       [[ $# == 2 && $1 == ios && ( $2 == export || $2 == finish ) ]]; }; then
  echo "Usage: $0 android | ios [export|finish]" >&2
  exit 2
fi
phase=${2:-build}
if [[ ${GITHUB_ACTIONS:-} != true || ${RUNNER_ENVIRONMENT:-} != github-hosted ||
      ${GITHUB_WORKSPACE:-} != "$PWD" || ${RUNNER_TEMP:-} != /* || ${GITHUB_OUTPUT:-} != /* ||
      $RUNNER_TEMP == "$PWD" || $RUNNER_TEMP == "$PWD"/* ]]; then
  echo "Run from the root of a disposable GitHub-hosted checkout." >&2
  exit 1
fi
case "$1:${RUNNER_OS:-}:${RUNNER_ARCH:-}" in
  android:Linux:X64) product=WonderMoney.apk; bundle=assets/index.android.bundle ;;
  ios:macOS:ARM64) product=WonderMoney.app; bundle=main.jsbundle ;;
  *) echo "Use a Linux x64 runner for Android or an Apple Silicon runner for iOS." >&2; exit 1 ;;
esac
git diff --exit-code --quiet HEAD --
revision=$(git rev-parse HEAD)

export NODE_ENV=production EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1
export EXPO_PUBLIC_APP_ENV=local EXPO_PUBLIC_API_BASE_URL=http://127.0.0.1:3001
export EXPO_PUBLIC_POSTHOG_KEY=phc_local_qa SENTRY_DISABLE_AUTO_UPLOAD=true
export SENTRY_DISABLE_NATIVE_DEBUG_UPLOAD=true COCOAPODS_DISABLE_STATS=true
unset EXPO_TOKEN SENTRY_AUTH_TOKEN WONDERMONEY_EXPO_OWNER WONDERMONEY_EAS_PROJECT_ID \
  WONDERMONEY_GOOGLE_SERVICES_FILE WONDERMONEY_PASSKEY_DOMAINS WONDERMONEY_APP_ATTEST_ENVIRONMENT

refresh_android() {
  local tools="$ANDROID_HOME/build-tools/37.0.0"
  # Update only our test app. Strip the previous JAR signatures, then align
  # native libraries and sign with the disposable Expo template's debug key.
  "$tools/apksigner" verify "$base/$product"
  cp "$base/$product" "$output/unsigned.apk"
  zip -q -d "$output/unsigned.apk" "$bundle" 'META-INF/*.SF' 'META-INF/*.RSA' 'META-INF/MANIFEST.MF'
  (cd "$fresh" && zip -q -0 "$output/unsigned.apk" "$bundle")
  "$tools/zipalign" -P 16 -f 4 "$output/unsigned.apk" "$output/aligned.apk"
  "$tools/apksigner" sign --ks android/app/debug.keystore --ks-key-alias androiddebugkey \
    --ks-pass pass:android --key-pass pass:android --v4-signing-enabled false \
    --out "$output/$product" "$output/aligned.apk"
  "$tools/apksigner" verify "$output/$product"
  "$tools/zipalign" -c -P 16 4 "$output/$product"
  unzip -p "$output/$product" "$bundle" | cmp - "$fresh/$bundle"
}

refresh_ios() {
  codesign --verify "$base/$product"
  ditto "$base/$product" "$output/$product"
  cp "$fresh/$bundle" "$output/$product/$bundle"
  codesign --force --sign - --preserve-metadata=entitlements,flags "$output/$product"
  codesign --verify "$output/$product"
  cmp "$output/$product/$bundle" "$fresh/$bundle"
}

prepare_mobile() {
  # Keep the monorepo's hoisted modules and shared package links. Expo may
  # rewrite package.json and generate native folders, so give it a fresh copy.
  scratch=$(mktemp -d "$PWD/apps/mobile-qa.XXXXXXXX")
  trap 'rm -rf "$scratch"' EXIT
  git archive "$revision:apps/mobile" | tar -xf - -C "$scratch"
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
  cli=$(node -p "require.resolve('expo/bin/cli')")
  node "$cli" prebuild --no-install --platform "$1"
}

if [[ $phase == build ]]; then
  output=$(mktemp -d "$RUNNER_TEMP/wm-qa-app.XXXXXXXX")
else
  output=${WM_IOS_BUNDLE:?Missing job-local iOS bundle directory}
  [[ -d "$output" && ! -L "$output" && "$output" == "$RUNNER_TEMP"/wm-ios-bundle.???????? &&
     ${output##*/} =~ ^wm-ios-bundle\.[a-zA-Z0-9]{8}$ ]]
fi
base="$RUNNER_TEMP/wm-native-base"
fresh="$output/export"
inventory="$GITHUB_WORKSPACE/.github/scripts/qa-bundle-assets.mjs"
(
  if [[ $phase == finish ]]; then
    # Bind this handoff to the checkout, the complete bytecode and the
    # exported asset inventory. Check all three before signing anything.
    test "$(cat "$output/revision")" = "$revision"
    git hash-object "$fresh/$bundle" | cmp - "$output/bytecode"
    node "$inventory" "$fresh" "$bundle" | cmp - "$output/assets.sha256"
  else
    mkdir "$fresh"
    prepare_mobile "$1"
    entry=$(node -e "require('expo/scripts/resolveAppEntry')" "$PWD" "$1" absolute)
    node "$cli" export:embed --entry-file "$entry" --platform "$1" --dev false --minify false \
      --bytecode --bundle-output "$fresh/$bundle" --assets-dest "$fresh/res"
    node "$inventory" "$fresh" "$bundle" > "$output/assets.sha256"
    if [[ $phase == export ]]; then
      # The cache restore can still be running. Never touch its directory.
      git hash-object "$fresh/$bundle" > "$output/bytecode"
      echo "$revision" > "$output/revision"
      exit 0
    fi
  fi

  mkdir -p "$base"
  if [[ -e "$base/$product" && -f "$base/assets.sha256" ]] && cmp -s "$base/assets.sha256" "$output/assets.sha256"; then
    if [[ $1 == android ]]; then refresh_android; else refresh_ios; fi
    echo "reuse=true" >> "$GITHUB_OUTPUT"
    exit 0
  fi

  # A cold iOS job needs a new Xcode project. The early Expo copy has
  # already been removed, and the verified Metro export stays intact.
  if [[ $phase == finish ]]; then prepare_mobile ios; fi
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
    unzip -p "$apk" "$bundle" > "$output/release.bundle"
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
    cp "$app/$bundle" "$output/release.bundle"
    xcrun lipo "$app/WonderMoney" -verify_arch arm64
    mv "$app" "$output/$product"
  fi
  # CocoaPods can supply its own Hermes compiler. Verify that Expo's compiler
  # produces the same bytecode format as the native build before caching it.
  cmp <(head -c 12 "$output/release.bundle") <(head -c 12 "$fresh/$bundle")
  # Only the unmodified full build and its resource digest enter the cache.
  rm -rf "${base:?}/$product"
  cp -R "$output/$product" "$base/$product"
  cp "$output/assets.sha256" "$base/assets.sha256"
  echo "reuse=false" >> "$GITHUB_OUTPUT"
)
git diff --exit-code --quiet HEAD --
test "$(git rev-parse HEAD)" = "$revision"
if [[ $phase != export ]]; then echo "app=$output/$product" >> "$GITHUB_OUTPUT"; fi
