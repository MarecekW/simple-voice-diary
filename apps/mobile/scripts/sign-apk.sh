#!/bin/sh
# Signs the release APK in place with the app's own key, and checks the result.
# usage: ANDROID_KEYSTORE=<file> ANDROID_KEYSTORE_PASSWORD=<password> sign-apk.sh <apk>
#
# The app was first published under Expo's public debug key. Android 13 and later accept
# the new key by the proof in signing/lineage; the versions before keep the old one, since their
# support for such a proof is missing (7 and 8) or less reliable (9 to 12).
set -eu
cd "$(dirname "$0")/.."
APK=$1
OLD=android/app/debug.keystore
OLD_CERTIFICATE=fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c
. scripts/android-tools.sh
"$APKSIGNER" sign \
  --ks "$OLD" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android \
  --next-signer --ks "$ANDROID_KEYSTORE" --ks-key-alias diary --ks-pass env:ANDROID_KEYSTORE_PASSWORD \
  --lineage signing/lineage --rotation-min-sdk-version 33 "$APK"
rm -f "$APK.idsig"

# A wrong certificate on any Android version would be an update that phone refuses.
# usage: expect <first API> <last API> <certificate> <the signer's line in apksigner's report>
expect() {
  found=$("$APKSIGNER" verify --min-sdk-version "$1" --max-sdk-version "$2" --print-certs "$APK" |
    sed -n "s/^.*$4.* certificate SHA-256 digest: //p")
  [ "$found" = "$3" ] || { echo "Android API $1 to $2: signed by '$found', not '$3'" >&2; exit 1; }
}
expect 24 32 "$OLD_CERTIFICATE" Signer
# From 33 the report names both signers, each with the versions it is for.
expect 33 36 "$(cat signing/certificate)" minSdkVersion=33
echo "Signed with the app's own key: $APK"
