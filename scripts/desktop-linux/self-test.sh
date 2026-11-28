#!/bin/sh
# Inside the container: the debug app's playback self-test under Xvfb, with a PulseAudio
# null sink as the speaker. Writes the report to the path given.
set -e
pulseaudio -D --exit-idle-time=-1 --system=false --disallow-exit 2>/dev/null || true
pactl load-module module-null-sink sink_name=nowhere >/dev/null 2>&1 || true
pactl set-default-sink nowhere >/dev/null 2>&1 || true
cargo build --quiet --features tauri/custom-protocol --bin simple-voice-diary
timeout 90 xvfb-run -a dbus-run-session -- "$CARGO_TARGET_DIR/debug/simple-voice-diary" --self-test "$1"
