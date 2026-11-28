# Build from the repository root: docker build -f apps/server/Dockerfile .

# The build stages run on the builder's own platform, also for an arm64 image built on amd64:
# their output is plain JavaScript, and better-sqlite3 carries prebuilt binaries for every
# platform in its package and picks one at run time. Nothing is compiled, and nothing but the
# runtime stage runs under emulation.
FROM --platform=$BUILDPLATFORM node:24.22.2-alpine3.24 AS build-base
ENV DO_NOT_TRACK=1 \
  TURBO_TELEMETRY_DISABLED=1 \
  NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /repo

# out/json holds only the manifests and the lockfile, out/full the sources: the installs
# below copy the manifests first, so they are redone only when a dependency changes.
FROM build-base AS pruner
COPY . .
RUN npx --yes turbo@2.11.10 prune server --docker

FROM build-base AS prod-deps
COPY --from=pruner /repo/out/json/ .
# Without scripts: npm would run node-gyp over better-sqlite3's binding.gyp, which needs
# Python only to decide that the prebuilt binary is enough.
RUN npm ci --omit=dev --workspace server --ignore-scripts

FROM build-base AS builder
COPY --from=pruner /repo/out/json/ .
RUN npm ci --ignore-scripts
COPY --from=pruner /repo/out/full/ .
RUN npx turbo run build --filter=server

# Starts as root only to make /data writable, then runs the server as "node".
FROM node:24.22.2-alpine3.24 AS runtime
RUN apk add --no-cache ffmpeg su-exec
WORKDIR /app
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=builder /repo/apps/server/package.json ./apps/server/package.json
COPY --from=builder /repo/apps/server/dist ./apps/server/dist
COPY --from=builder /repo/apps/server/drizzle ./apps/server/drizzle
COPY apps/server/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# `diary` runs the CLI as "node" even from a root `docker exec`, so it never leaves files
# the server cannot open.
COPY apps/server/diary.sh /usr/local/bin/diary
RUN mkdir -p /data && chown node:node /data
# NO_COLOR keeps ANSI colour codes out of `docker logs`.
ENV NODE_ENV=production DATA_DIR=/data PORT=8080 NO_COLOR=1
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/healthz >/dev/null || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "apps/server/dist/main.js"]
