#!/bin/sh
# Makes sure the data directory is writable by the unprivileged user, then drops to it.
# A bind mount (./data:/data) is created by Docker as root on Linux, which the server,
# running as "node", could not write to.
set -e
DATA_DIR="${DATA_DIR:-/data}"
# Diaries and password hashes: for the server's user only, not for every account on the host.
umask 077

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  # Only the top level: never walk a large audio tree on every start.
  if [ "$(stat -c %u "$DATA_DIR")" != "$(id -u node)" ]; then
    chown node:node "$DATA_DIR"
  fi
  chmod 700 "$DATA_DIR"
  exec su-exec node "$@"
fi

# Started with an explicit --user: we cannot fix ownership, so say exactly what is wrong.
if ! mkdir -p "$DATA_DIR" 2>/dev/null || ! [ -w "$DATA_DIR" ]; then
  echo "simple-voice-diary: $DATA_DIR is not writable by user $(id -u):$(id -g)." >&2
  echo "Fix it on the host with:  chown -R $(id -u):$(id -g) <your data folder>" >&2
  exit 1
fi
exec "$@"
