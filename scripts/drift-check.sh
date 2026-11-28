#!/bin/sh
# Runs a generator and fails if the files it produces differ from what is staged or committed
# (generated, never hand-copied). A new, untracked output also counts as drift.
# usage: drift-check.sh <label> <regenerate command> <path>...
set -e
cd "$(dirname "$0")/.."
LABEL=$1; REGEN=$2; shift 2
sh -c "$REGEN" >/dev/null
CHANGED=$(git diff --name-only -- "$@"; git ls-files --others --exclude-standard -- "$@")
if [ -n "$CHANGED" ]; then
  echo "$LABEL drift: generated files do not match their source."
  echo "$CHANGED" | sed 's/^/  /'
  echo "Run: $REGEN   and commit the result."
  exit 1
fi
echo "$LABEL: generated files are up to date."
