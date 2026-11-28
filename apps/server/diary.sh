#!/bin/sh
# The operator's CLI. `docker exec` runs as root: drop to "node" so it never leaves
# root-owned database files the server could not open.
umask 077
if [ "$(id -u)" = "0" ]; then exec su-exec node node /app/apps/server/dist/cli.js "$@"; fi
exec node /app/apps/server/dist/cli.js "$@"
