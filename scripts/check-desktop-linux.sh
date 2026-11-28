#!/bin/sh
# The desktop app's Rust workspace built and tested on Linux, in a Debian container with the
# distribution's GStreamer and WebKitGTK (scripts/desktop-linux/): the Linux encoder's round
# trip, and the web view's playback self-test under Xvfb. The workspace's Windows code is
# type-checked here too. Run before a release, like check-image.sh. The build cache lives in
# Docker volumes.
set -e
cd "$(dirname "$0")/.."
IMAGE=simple-voice-diary-desktop-linux
REPORT=apps/desktop/src-tauri/target/linux-self-test.json
docker build -q -t "$IMAGE" scripts/desktop-linux >/dev/null
# The debug web code (the self-test) is part of the bundle only in a debug build.
(cd apps/desktop && TAURI_ENV_DEBUG=true npx vite build --logLevel error)
rm -f "$REPORT"
mkdir -p "$(dirname "$REPORT")"
docker run --rm \
  -v "$PWD":/repo \
  -v svd-desktop-linux-target:/target \
  -v svd-desktop-linux-cargo:/usr/local/cargo/registry \
  -e CARGO_TARGET_DIR=/target \
  -w /repo/apps/desktop/src-tauri \
  "$IMAGE" sh -c "cargo clippy --workspace --all-targets --quiet -- -D warnings \
    && cargo clippy --workspace --all-targets --quiet --target x86_64-pc-windows-gnu -- -D warnings \
    && cargo test --workspace --quiet \
    && sh /repo/scripts/desktop-linux/self-test.sh /repo/$REPORT"
node scripts/desktop-self-test.mjs "$REPORT"
echo "Desktop Linux check passed."
