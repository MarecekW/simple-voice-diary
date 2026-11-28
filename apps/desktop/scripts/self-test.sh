#!/bin/sh
# Builds the Dev app and runs its playback self-test on this Mac (a short quiet tone plays).
# Linux runs the same test in `scripts/check-desktop-linux.sh`.
set -e
cd "$(dirname "$0")/.."
npm run -s app:debug >/dev/null
APP="src-tauri/target/debug/bundle/macos/Simple Voice Diary Dev.app"
REPORT=src-tauri/target/self-test.json
rm -f "$REPORT"
"$APP/Contents/MacOS/simple-voice-diary" --self-test "$PWD/$REPORT" &
PID=$!
i=0
while [ ! -f "$REPORT" ] && [ $i -lt 60 ]; do sleep 1; i=$((i + 1)); done
kill $PID 2>/dev/null || true
node ../../scripts/desktop-self-test.mjs "$REPORT"
