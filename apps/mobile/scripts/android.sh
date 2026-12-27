#!/bin/sh
# Builds the Android app without an Expo account or CI: apps/mobile/SimpleVoiceDiary.apk.
#
# With ANDROID_KEYSTORE (a file) and ANDROID_KEYSTORE_PASSWORD, from the environment or
# apps/mobile/.env.local, it is the real app, dev.simplevoicediary. Without them it is
# "Simple Voice Diary Dev", dev.simplevoicediary.dev, an app beside the real one: Android would
# not install it over the real one, and removing that one loses what has not synced.
# ANDROID_KEY_REQUIRED=1 (a release) refuses to build without the key.
set -eu
cd "$(dirname "$0")/.."
# What the environment says stands over the file: ANDROID_KEYSTORE= builds the Dev app here.
GIVEN=${ANDROID_KEYSTORE-unset}
[ -f .env.local ] && set -a && . ./.env.local && set +a
[ "$GIVEN" = unset ] || ANDROID_KEYSTORE=$GIVEN
export EXPO_NO_TELEMETRY=1

if [ -n "${ANDROID_KEYSTORE:-}" ]; then
  [ -f "$ANDROID_KEYSTORE" ] || { echo "ANDROID_KEYSTORE is not a file: $ANDROID_KEYSTORE" >&2; exit 1; }
  [ -n "${ANDROID_KEYSTORE_PASSWORD:-}" ] || { echo "ANDROID_KEYSTORE_PASSWORD is not set" >&2; exit 1; }
  export ANDROID_KEYSTORE_PASSWORD
  unset APP_VARIANT
elif [ "${ANDROID_KEY_REQUIRED:-}" = 1 ]; then
  echo "A release needs ANDROID_KEYSTORE and ANDROID_KEYSTORE_PASSWORD" >&2
  exit 1
else
  export APP_VARIANT=dev
fi

npx expo prebuild --platform android --clean
(cd android && ./gradlew :app:assembleRelease)
rm -f SimpleVoiceDiary.apk
BUILT=android/app/build/outputs/apk/release/app-release.apk
if [ -n "${ANDROID_KEYSTORE:-}" ]; then
  sh scripts/sign-apk.sh "$BUILT"
fi
cp "$BUILT" SimpleVoiceDiary.apk
echo "SimpleVoiceDiary.apk${APP_VARIANT:+ (the Dev app: no signing key here)}"
