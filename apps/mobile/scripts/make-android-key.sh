#!/bin/sh
# Makes the key that signs the Android app, once and for ever: a lost key means no more updates
# for anyone who has the app. Asks for a password, and writes
#   <folder>/android.keystore       the key: back it up twice; never commit it
#   apps/mobile/signing/lineage     proof, signed by the old key, that this one follows it
#   apps/mobile/signing/certificate the new certificate's fingerprint, which the builds check
# The last two hold no secret and are committed.
#
# usage: make-android-key.sh <folder outside the repository>
set -eu
[ $# -eq 1 ] || { echo "usage: make-android-key.sh <folder outside the repository>" >&2; exit 2; }
mkdir -p "$1"
FOLDER=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
KEYSTORE="$FOLDER/android.keystore"
case "$FOLDER/" in "$(cd ../.. && pwd)"/*) echo "Choose a folder outside the repository." >&2; exit 1 ;; esac
for made in "$KEYSTORE" signing/lineage; do
  [ ! -e "$made" ] || { echo "$made exists already; nothing was changed." >&2; exit 1; }
done
# The key the app was signed with until now: Expo's, the same in every project.
. scripts/android-tools.sh
[ -f "$OLD" ] || { echo "Run 'npm run build:android -w mobile' first: it writes $OLD." >&2; exit 1; }
# certificate <keystore> <alias> <environment variable with its password>: its SHA-256
certificate() {
  keytool -list -v -keystore "$1" -alias "$2" -storepass:env "$3" 2>/dev/null |
    sed -n 's/^.*SHA256: //p' | tr -d ':' | tr 'A-F' 'a-f'
}
export OLD_PASSWORD=android
[ "$(certificate "$OLD" androiddebugkey OLD_PASSWORD)" = "$OLD_CERTIFICATE" ] ||
  { echo "$OLD is not the key the app was published with; nothing was made." >&2; exit 1; }

trap 'stty echo 2>/dev/null || true' EXIT
stty -echo
printf 'A password for the key (at least 12 characters): '; IFS= read -r ANDROID_KEYSTORE_PASSWORD; echo
printf 'Once more: '; IFS= read -r again; echo
stty echo
[ "$ANDROID_KEYSTORE_PASSWORD" = "$again" ] || { echo "The two differ; nothing was made." >&2; exit 1; }
[ ${#ANDROID_KEYSTORE_PASSWORD} -ge 12 ] || { echo "Too short; nothing was made." >&2; exit 1; }
# The key is made here and opened by another Java on another system: nothing they could read
# differently, and no space at an end that a copy would lose.
case "$ANDROID_KEYSTORE_PASSWORD" in
  *[!A-Za-z0-9._+=@%:,-]*) echo "Use only letters, digits and . _ + = @ % : , - in it; nothing was made." >&2; exit 1 ;;
esac
export ANDROID_KEYSTORE_PASSWORD
# From here a failure leaves files behind that nothing was signed with yet.
trap 'stty echo 2>/dev/null || true; [ -f signing/certificate ] || echo "Not finished. Nothing is signed with this key yet: delete $KEYSTORE and apps/mobile/signing, and run this again." >&2' EXIT

keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -alias diary \
  -keyalg RSA -keysize 4096 -validity 18250 -dname "CN=Simple Voice Diary" \
  -storepass:env ANDROID_KEYSTORE_PASSWORD
chmod 600 "$KEYSTORE"
mkdir -p signing
# What the old key may still do: hand over the installed app, and the permission the app
# declares for itself (Android refuses the update without it). Anyone has that key, so nothing
# more, and never going back to it.
"$APKSIGNER" rotate --out signing/lineage \
  --old-signer --ks "$OLD" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android \
  --set-installed-data true --set-permission true \
  --set-shared-uid false --set-auth false --set-rollback false \
  --new-signer --ks "$KEYSTORE" --ks-key-alias diary --ks-pass env:ANDROID_KEYSTORE_PASSWORD
NEW_CERTIFICATE=$(certificate "$KEYSTORE" diary ANDROID_KEYSTORE_PASSWORD)
[ ${#NEW_CERTIFICATE} -eq 64 ] || { echo "The new certificate could not be read." >&2; exit 1; }
echo "$NEW_CERTIFICATE" > signing/certificate
echo "Made $KEYSTORE. Now make two backups of it, and keep its password in your password manager."
