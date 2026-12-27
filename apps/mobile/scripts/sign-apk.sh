#!/bin/sh
# Signs a release APK with the app's own key and checks the result.
# usage: ANDROID_KEYSTORE=<file> ANDROID_KEYSTORE_PASSWORD=<password> sign-apk.sh <built apk> <signed apk>
# <signed apk> is written only when every check has passed.
#
# The app was first published under Expo's public debug key. Android 13 and later accept
# the new key by the proof in signing/lineage; the versions before keep the old one, since their
# support for such a proof is missing (7 and 8) or less reliable (9 to 12).
set -eu
cd "$(dirname "$0")/.."
[ $# -eq 2 ] || { echo "usage: sign-apk.sh <built apk> <signed apk>" >&2; exit 2; }
[ -f "${ANDROID_KEYSTORE:-}" ] || { echo "ANDROID_KEYSTORE is not a file" >&2; exit 1; }
[ -n "${ANDROID_KEYSTORE_PASSWORD:-}" ] || { echo "ANDROID_KEYSTORE_PASSWORD is not set" >&2; exit 1; }
export ANDROID_KEYSTORE_PASSWORD
[ -s signing/certificate ] || { echo "apps/mobile/signing/certificate is missing (make-android-key.sh)" >&2; exit 1; }
. scripts/android-tools.sh
rm -f "$2"
APK="$1.signed"
trap 'rm -f "$APK" "$APK.idsig"' EXIT
"$APKSIGNER" sign \
  --ks "$OLD" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android \
  --next-signer --ks "$ANDROID_KEYSTORE" --ks-key-alias diary --ks-pass env:ANDROID_KEYSTORE_PASSWORD \
  --lineage signing/lineage --rotation-min-sdk-version 33 --out "$APK" "$1"

# A wrong certificate on any Android version would be an update that phone refuses.
# usage: expect <first API> <last API> <certificate> <the signer's line in apksigner's report>
expect() {
  found=$("$APKSIGNER" verify --min-sdk-version "$1" --max-sdk-version "$2" --print-certs "$APK" |
    sed -n "s/^.*$4.* certificate SHA-256 digest: //p")
  [ -n "$found" ] && [ "$found" = "$3" ] ||
    { echo "Android API $1 to $2: signed by '$found', not '$3'" >&2; exit 1; }
}
expect 24 32 "$OLD_CERTIFICATE" Signer
# From 33 the report names both signers, each with the versions it is for.
expect 33 36 "$(cat signing/certificate)" minSdkVersion=33
mv "$APK" "$2"
echo "Signed with the app's own key: $2"
