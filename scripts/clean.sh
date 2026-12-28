#!/bin/sh
# Deletes what the builds leave behind and make again: the build folders, Turborepo's cache and
# this project's Docker build volumes. Nothing a person made: the signing files, .env.local and
# the finished .apk and .ipa stay.
set -eu
cd "$(dirname "$0")/.."

rm -rf .turbo apps/*/.turbo packages/*/.turbo apps/*/dist
rm -rf apps/desktop/src-tauri/target
rm -rf apps/mobile/android apps/mobile/ios apps/mobile/modules/*/android/build

# Gradle builds each native package inside its own folder.
for modules in node_modules apps/mobile/node_modules; do
  [ -d "$modules" ] || continue
  find "$modules" -type d \( -path "*/android/build" -o -path "*/android/.cxx" \) -prune -exec rm -rf {} +
done

if docker info >/dev/null 2>&1; then
  docker volume rm -f svd-desktop-linux-target svd-desktop-linux-cargo
else
  echo "Docker is not running: its build volumes stay."
fi
