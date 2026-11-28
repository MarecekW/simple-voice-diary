#!/bin/sh
# Builds the server image and checks it the way an operator would run it.
# usage: check-image.sh [--all]
#   default: the local architecture.   --all: linux/amd64 and linux/arm64, each built AND run.
set -e
cd "$(dirname "$0")/.."

check_platform() {
  PLATFORM=$1
  TAG="simple-voice-diary:check-$(echo "$PLATFORM" | tr '/' '-')"
  NAME="svd-check-$$"
  VOL="svd-check-vol-$$"
  PLAT=""; [ "$PLATFORM" = "local" ] || PLAT="--platform $PLATFORM"
  echo "== $PLATFORM"
  echo "▶ docker build"
  docker build -q $PLAT -f apps/server/Dockerfile -t "$TAG" . >/dev/null

  # A data volume that is non-empty and owned by root: what a bind mount looks like on Linux.
  docker volume create "$VOL" >/dev/null
  docker run --rm $PLAT -v "$VOL:/data" --entrypoint sh --user 0 "$TAG" -c 'touch /data/.keep && chown -R 0:0 /data'
  docker run -d --rm $PLAT --name "$NAME" -v "$VOL:/data" -p 127.0.0.1:18080:8080 "$TAG" >/dev/null
  trap 'docker stop "$NAME" >/dev/null 2>&1 || true; docker volume rm "$VOL" >/dev/null 2>&1 || true' EXIT

  echo "▶ /healthz with a root-owned data volume"
  BODY=""
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    BODY=$(curl -fsS http://127.0.0.1:18080/healthz 2>/dev/null) && break; sleep 1
  done
  echo "$BODY" | grep -q '"status":"ok"' || { echo "healthz failed: $BODY"; docker logs "$NAME" 2>&1 | tail -20; exit 1; }
  echo "  $BODY"
  echo "▶ runs as: $(docker exec "$NAME" sh -c 'ps -o user,args | grep "[d]ist/main.js" | head -1')"
  docker exec "$NAME" sh -c 'ps -o user,args | grep "[d]ist/main.js"' | grep -q "^node" || { echo "server is not running as node"; exit 1; }
  docker exec "$NAME" test -f /data/db/diary.sqlite || { echo "database was not created in the volume"; exit 1; }
  echo "▶ error shape";      curl -s http://127.0.0.1:18080/api/v1/nope | grep -q '"code":"not_found"' || { echo "404 is not in the error shape"; exit 1; }
  echo "▶ register, create an entry, upload audio, wait for it to be ready"
  API=http://127.0.0.1:18080/api/v1; V="X-Client-Version: $(sed -n 's/^export const SERVER_VERSION = "\(.*\)";/\1/p' apps/server/src/version.ts)"; J="Content-Type: application/json"
  TOKEN=$(curl -fsS -H "$J" -d '{"username":"check","displayName":"Check","password":"a long password","deviceName":"curl","platform":"linux"}' "$API/setup/register" | sed 's/.*"token":"\([^"]*\)".*/\1/')
  [ -n "$TOKEN" ] || { echo "registration failed"; exit 1; }
  ID=0190a1b2-0000-7000-8000-000000000001
  curl -fsS -X PUT -H "$J" -H "$V" -H "Authorization: Bearer $TOKEN" "$API/entries/$ID" \
    -d '{"mutationId":"0190a1b2-0000-7000-8000-0000000000a1","fields":{"pinnedAt":"2026-11-10T08:00:00.000Z","pinnedTz":"Europe/Bratislava","recordedAt":"2026-11-10T08:00:00.000Z","recordedTz":"Europe/Bratislava"}}' >/dev/null
  CLIP=$(mktemp); docker exec "$NAME" sh -c 'ffmpeg -v error -f lavfi -i "sine=frequency=440:duration=3" -ac 1 -ar 48000 -c:a aac -b:a 64k -f adts -' > "$CLIP"
  SHA=$(shasum -a 256 "$CLIP" | cut -d" " -f1)
  curl -fsS -X PUT -H "$V" -H "Authorization: Bearer $TOKEN" -H "Content-Type: audio/aac" -H "X-Content-SHA256: $SHA" -H "X-Duration-Ms: 3000" --data-binary "@$CLIP" "$API/entries/$ID/audio" >/dev/null
  rm -f "$CLIP"; STATUS=""
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    STATUS=$(curl -fsS -H "$V" -H "Authorization: Bearer $TOKEN" "$API/sync/changes?since=0" | sed 's/.*"audioStatus":"\([a-z_]*\)".*/\1/')
    [ "$STATUS" = "ready" ] && break; sleep 1
  done
  [ "$STATUS" = "ready" ] || { echo "audio did not become ready (status: $STATUS)"; docker logs "$NAME" 2>&1 | tail -20; exit 1; }
  CODE=$(curl -s -o /dev/null -w '%{http_code}' -H "$V" -H "Authorization: Bearer $TOKEN" -H "Range: bytes=0-99" "$API/entries/$ID/audio")
  [ "$CODE" = "206" ] || { echo "ranged download answered $CODE"; exit 1; }
  echo "▶ diary CLI through docker exec (as root) leaves no root-owned files"
  docker exec "$NAME" diary reset-sync-epoch >/dev/null
  docker exec "$NAME" diary reset-password check | grep -q "Temporary password" || { echo "reset-password failed"; exit 1; }
  ROOT_OWNED=$(docker exec "$NAME" find /data -user root | wc -l | tr -d ' ')
  # /data/.keep is the marker this script created as root before the server started.
  [ "$ROOT_OWNED" -le 1 ] || { echo "root-owned files under /data:"; docker exec "$NAME" find /data -user root; exit 1; }
  CODE=$(curl -s -o /dev/null -w '%{http_code}' -H "$V" -H "Authorization: Bearer $TOKEN" "$API/auth/me")
  [ "$CODE" = "401" ] || { echo "old token still works after reset-password ($CODE)"; exit 1; }
  curl -fsS http://127.0.0.1:18080/healthz >/dev/null || { echo "server unhealthy after the CLI ran"; exit 1; }
  echo "▶ media pipeline";   docker exec -i --user node "$NAME" sh < apps/server/test/media/pipeline.sh
  echo "▶ non-root start with an unwritable volume explains itself"
  OUT=$(docker run --rm $PLAT --user 1234:1234 -v "$VOL:/data" "$TAG" 2>&1 || true)
  echo "$OUT" | grep -q "is not writable by user 1234:1234" || { echo "missing explanation: $OUT"; exit 1; }
  docker stop "$NAME" >/dev/null; docker volume rm "$VOL" >/dev/null; trap - EXIT
  echo "  ok ($(docker image inspect "$TAG" --format '{{.Size}}' | awk '{printf "%.0f MB", $1/1048576}'))"
}

if [ "$1" = "--all" ]; then
  check_platform linux/arm64
  check_platform linux/amd64
else
  check_platform local
fi
echo "image check passed."
