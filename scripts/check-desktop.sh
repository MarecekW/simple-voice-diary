#!/bin/sh
# The Rust half of the desktop app in `npm run check`: format, lint, tests. Its TypeScript is
# checked with the other workspaces.
set -e
cd "$(dirname "$0")/../apps/desktop/src-tauri"
echo "▶ cargo fmt";    cargo fmt --all --check
echo "▶ cargo clippy"; cargo clippy --workspace --all-targets --quiet -- -D warnings
echo "▶ cargo test"
# The tests also write the TypeScript twins of the IPC types (ts-rs): made afresh, so a type
# that is gone shows as drift too. A failed or stopped run puts the old ones back.
KEPT=$(mktemp -d)
put_back() {
  if [ -d "$KEPT/generated" ]; then rm -rf ../src/generated; mv "$KEPT/generated" ../src/; fi
  rm -rf "$KEPT"
}
trap put_back EXIT
trap 'exit 130' INT TERM
if [ -d ../src/generated ]; then mv ../src/generated "$KEPT/"; fi
# No pipe: under plain sh a pipeline returns the last command's status.
LOG=$(mktemp)
if ! cargo test --workspace --quiet >"$LOG" 2>&1; then
  cat "$LOG"; rm -f "$LOG"
  echo "cargo test failed."
  exit 1
fi
grep "^test result" "$LOG" | awk '{n += $4} END {print "  tests passed: " n}'; rm -f "$LOG"; rm -rf "$KEPT/generated"
CHANGED=$(cd ../../.. && git diff --name-only -- apps/desktop/src/generated; git ls-files --others --exclude-standard -- apps/desktop/src/generated)
if [ -n "$CHANGED" ]; then
  echo "Desktop IPC types drift: apps/desktop/src/generated does not match the Rust types."
  echo "$CHANGED" | sed 's/^/  /'
  echo "Run: sh scripts/check-desktop.sh   and commit the result."
  exit 1
fi
echo "Desktop check passed."
