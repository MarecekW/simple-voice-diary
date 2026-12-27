#!/bin/sh
# Builds the iOS app without an Expo account or CI.
# usage: ios.sh install | ipa | check
#   install  Release, signed by APPLE_TEAM_ID (apps/mobile/.env.local), bundle ID
#            dev.simplevoicediary.dev, installed on the paired device (DEVICE= to choose one).
#   ipa      Release, unsigned, bundle ID dev.simplevoicediary.sideload, written to
#            apps/mobile/SimpleVoiceDiary.ipa for someone to sign with their own Apple ID.
#            IOS_COMPILE_CACHE=<absolute folder> keeps Xcode's compiled files there for the
#            next build.
#   check    a Debug build for the simulator: the native side still compiles. Signed to run
#            locally (no team), since the keychain refuses an app with no signature at all.
set -e
cd "$(dirname "$0")/.."
MODE=$1
[ -f .env.local ] && set -a && . ./.env.local && set +a
export EXPO_NO_TELEMETRY=1

case "$MODE" in
  install) export APP_VARIANT=dev ;;
  ipa) export APP_VARIANT=sideload ;;
  check) unset APP_VARIANT ;;
  *) echo "usage: ios.sh install | ipa | check" >&2; exit 2 ;;
esac

npx expo prebuild --platform ios --clean
WORKSPACE=$(ls -d ios/*.xcworkspace | head -1)
SCHEME=$(basename "$WORKSPACE" .xcworkspace)
OUT=ios/xcode
rm -rf "$OUT"

case "$MODE" in
  install)
    [ -n "$APPLE_TEAM_ID" ] || { echo "APPLE_TEAM_ID is not set (apps/mobile/.env.local)" >&2; exit 1; }
    xcodebuild -workspace "$WORKSPACE" -scheme "$SCHEME" -configuration Release \
      -destination 'generic/platform=iOS' -derivedDataPath "$OUT" \
      -allowProvisioningUpdates DEVELOPMENT_TEAM="$APPLE_TEAM_ID" -quiet build
    DEVICE=${DEVICE:-$(xcrun devicectl list devices 2>/dev/null | awk '/physical/ && (/available \(paired\)/ || / connected /) { for (i = 1; i <= NF; i++) if ($i == "(UDID)") print $(i - 1) }' | head -1)}
    [ -n "$DEVICE" ] || { echo "no paired device is available" >&2; exit 1; }
    xcrun devicectl device install app --device "$DEVICE" "$OUT/Build/Products/Release-iphoneos/$SCHEME.app"
    ;;
  ipa)
    xcodebuild -workspace "$WORKSPACE" -scheme "$SCHEME" -configuration Release \
      -destination 'generic/platform=iOS' -archivePath "$OUT/app.xcarchive" \
      ${IOS_COMPILE_CACHE:+COMPILATION_CACHE_ENABLE_CACHING=YES "COMPILATION_CACHE_CAS_PATH=$IOS_COMPILE_CACHE"} \
      CODE_SIGNING_ALLOWED=NO -quiet archive
    mkdir -p "$OUT/Payload"
    cp -R "$OUT/app.xcarchive/Products/Applications/$SCHEME.app" "$OUT/Payload/"
    rm -f SimpleVoiceDiary.ipa
    (cd "$OUT" && zip -qry ../../SimpleVoiceDiary.ipa Payload)
    echo "SimpleVoiceDiary.ipa"
    ;;
  check)
    xcodebuild -workspace "$WORKSPACE" -scheme "$SCHEME" -configuration Debug \
      -destination 'generic/platform=iOS Simulator' -derivedDataPath "$OUT" \
      CODE_SIGN_IDENTITY=- -quiet build
    ;;
esac
