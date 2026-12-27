#!/bin/sh
# Builds the Android app without an Expo account or CI.
# usage: android.sh [unsigned]
#
# With ANDROID_KEYSTORE (a file) and ANDROID_KEYSTORE_PASSWORD, from apps/mobile/.env.local or the
# environment, which wins, SimpleVoiceDiary.apk is the real app, dev.simplevoicediary. Without
# them it is "Simple Voice Diary Dev", dev.simplevoicediary.dev, an app beside the real one: Android
# would not install it over the real one, and removing that one loses what has not synced.
#
# unsigned   the real app, left where Gradle writes it, for sign-apk.sh to sign: how a release is
#            built, so that nothing the build runs is given the key.
set -eu
cd "$(dirname "$0")/.."
BUILT=android/app/build/outputs/apk/release/app-release.apk
rm -f SimpleVoiceDiary.apk
export EXPO_NO_TELEMETRY=1

# The build's own tools and packages never see the key.
build() {
  env -u ANDROID_KEYSTORE -u ANDROID_KEYSTORE_PASSWORD npx expo prebuild --platform android --clean
  (cd android && env -u ANDROID_KEYSTORE -u ANDROID_KEYSTORE_PASSWORD ./gradlew :app:assembleRelease)
}

unset APP_VARIANT
case "${1:-}" in
  unsigned)
    build
    echo "$BUILT (not signed with the app's key yet)"
    exit 0
    ;;
  "") ;;
  *) echo "usage: android.sh [unsigned]" >&2; exit 2 ;;
esac

given=${ANDROID_KEYSTORE-unset}
given_password=${ANDROID_KEYSTORE_PASSWORD-unset}
[ ! -f .env.local ] || . ./.env.local
[ "$given" = unset ] || ANDROID_KEYSTORE=$given
[ "$given_password" = unset ] || ANDROID_KEYSTORE_PASSWORD=$given_password

if [ -z "${ANDROID_KEYSTORE:-}" ]; then
  export APP_VARIANT=dev
  build
  cp "$BUILT" SimpleVoiceDiary.apk
  echo "SimpleVoiceDiary.apk (the Dev app: no signing key here)"
  exit 0
fi
# Said before the build, not after it.
[ -f "$ANDROID_KEYSTORE" ] || { echo "ANDROID_KEYSTORE is not a file: $ANDROID_KEYSTORE" >&2; exit 1; }
build
export ANDROID_KEYSTORE ANDROID_KEYSTORE_PASSWORD
sh scripts/sign-apk.sh "$BUILT" SimpleVoiceDiary.apk
