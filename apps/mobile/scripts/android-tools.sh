# Sourced from apps/mobile: the Android SDK's apksigner, and the key the app was signed with up
# to 0.1.5: Expo's debug key, the same in every project.
OLD=android/app/debug.keystore
OLD_CERTIFICATE=fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c
SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}
APKSIGNER=$(ls "$SDK"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -1)
[ -n "$APKSIGNER" ] || { echo "apksigner not found under $SDK/build-tools" >&2; exit 1; }
