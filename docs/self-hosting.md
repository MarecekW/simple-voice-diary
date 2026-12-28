# Self-hosting

The README has the short version. This is how the server runs, what to configure and what it guarantees.

## The image

- One image, `ghcr.io/marecekw/simple-voice-diary`, for `amd64` and `arm64`, so it runs on a NAS or a Raspberry Pi. No GPU. Tags: `latest`, each version (`0.1.5`), `<major>.<minor>`, and `edge` (the newest build of `main`).
- A multi-stage build onto an Alpine-based Node 24 image with ffmpeg. The base is pinned to an exact Node and Alpine release by tag, so a rebuild cannot pick up another Alpine and with it another ffmpeg; Renovate proposes updates. `.env` files never enter it.
- The container starts as root only to make `/data` writable (Docker creates a bind-mounted folder as root), then runs the server as the unprivileged `node` user. Started with an explicit `--user`, it refuses an unwritable `/data` and prints the `chown` command that fixes it.
- One Node process runs the API and the job runner; ffmpeg runs as a child process and is killed on shutdown.
- **At boot:** if migrations are pending, the database is snapshotted (`VACUUM INTO` a temporary name, then renamed) → migrations run → jobs stuck in `running` are re-queued → the server starts.
- SQLite in WAL mode with `busy_timeout=5000` and short transactions. **`/data` must be a local filesystem** (not NFS, SMB or virtiofs). Export and audio are streamed, never buffered.

## Compose

```yaml
services:
  simple-voice-diary:
    image: ghcr.io/marecekw/simple-voice-diary:latest
    restart: unless-stopped
    ports: ["127.0.0.1:8080:8080"]
    environment:
      TRUST_PROXY: "1"
    volumes: ["./data:/data"]
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "5" }
```

## Reaching it

- Put HTTPS in front: `tailscale serve` (HTTPS on `*.ts.net`) or a reverse proxy with TLS.
- The proxy must allow **200 MB bodies that take long**: the server waits up to an hour for one request, since a long recording over a slow link can take half an hour. Traefik cuts any request after 60 s unless its entrypoint's `respondingTimeouts.readTimeout` is raised (e.g. to `1h`). Don't buffer audio or export responses.
- Publish the port on `127.0.0.1` only when the proxy runs on the same host: Docker's published ports go around host firewalls such as ufw.
- `TRUST_PROXY` is the number of proxies in front (`1` behind one, `2` behind Cloudflare and one), never `true`. To expose the port on a LAN with no proxy, drop the IP **and** remove `TRUST_PROXY`: with it set and no proxy in front, a client names its own address and the sign-in rate limit means nothing.
- Then open `/healthz` and **create the first account at once** in one of the apps: until then anyone who reaches the server can, and the first account is the admin.

## Configuration

| Variable               | Default   | What it does                                                                                                |
| ---------------------- | --------- | ----------------------------------------------------------------------------------------------------------- |
| `TRUST_PROXY`          | `0`       | How many proxies stand in front.                                                                            |
| `PORT`                 | `8080`    | The port inside the container.                                                                              |
| `HOST`                 | `0.0.0.0` | The address it listens on. Leave it in Docker; `127.0.0.1` keeps a server run without it to its own machine |
| `DATA_DIR`             | `/data`   | Where the database, audio and backups are kept.                                                             |
| `MAX_UPLOAD_MB`        | `200`     | The largest recording accepted in one upload.                                                               |
| `TRASH_RETENTION_DAYS` | `30`      | How long deleted entries can be restored.                                                                   |
| `LOG_LEVEL`            | `log`     | `error`, `warn`, `log`, `debug` or `verbose`, or pino's `fatal`, `info`, `trace`, `silent`.                 |

The longest recording is 8 hours, fixed. The apps stop and save just under the upload limit or five minutes before 8 hours, whichever comes first (at 200 MB the size comes first, after about 6½ hours, or 2¼ in Hi-Fi quality).

## Logs

JSON lines on stdout (`nestjs-pino`), the level as a word. Read them with `docker logs <container> | npx pino-pretty`, or let Loki or any collector read them as they are. Set Docker's log rotation, or the log grows for ever.

- **One line per API request:** method, path without its query, status (or `aborted` when the client gave up), `responseTime`, route, client address (`TRUST_PROXY` decides which hop), `reqId` (an inbound `X-Request-Id` is reused when it looks like an id, and echoed in the answer), `userId`, `deviceId` and the API's `errorCode`. 2xx–4xx are info, 403 and 429 warn, 5xx and 507 error; a successful `GET /sync/changes` or `/auth/me` (polled by every client) is debug. `/healthz` and paths outside `/api` are not logged.
- **Events** with a stable `event` field: `auth.*` (registered, login, login_failed with a reason for the operator, logout, password_changed, password_change_refused), `users.*`, `devices.revoked`, `entries.*` (created, updated with the changed field names, deleted, restored, purged, clock_ahead), `tags.*`, `audio.upload_accepted`, `media.converted`, `media.length_mismatch`, `job.*`, `request.failed`, `backup.*`, `export.*`, `background.*`, `settings.updated`, `server.started`.
- **Never logged:** titles, notes, tag names, display and device names, a typed username, passwords, tokens and their hashes, headers, bodies, query strings, audio hashes. Errors are logged as `err`, whose serializer keeps the kind, the driver's code and the stack, and takes paths and long hex strings out of messages; a failed statement's values never appear. A test logs at the lowest level and searches every line for planted secrets.
- The `diary` CLI prints to the terminal only.

## Users and passwords

- The admin adds users in either app (Server and users → New user) with a one-time password.
- A forgotten password: `docker exec <container> diary reset-password <username>`.

## Backups

- The database is snapshotted nightly into `/data/backups/diary-YYYY-MM-DD.sqlite` (written to a temporary name and renamed; 14 kept).
- Back up the whole `/data` folder with the host's backup tool, plus one off-site or offline copy. The copies on devices are **not** backups: a deletion syncs everywhere.
- **After restoring a backup:** `docker exec <container> diary reset-sync-epoch`. The apps then sync from scratch and send whatever the restored server is missing.

## Security

- HTTPS comes from the reverse proxy or `tailscale serve`.
- Argon2id passwords. Sign-in endpoints are limited to 10 attempts a minute per client address and username, and 60 per address (for IPv6, per /64 network, since one client has all of it); an unknown user, a wrong password and a disabled account get the same answer in the same time. Disabled users and revoked devices are refused on every request. No cookies, so no CSRF surface.
- A read-only sign-in (for a plugin in another app) can fetch entries and recordings and sign itself out; the server refuses it everything else, and tells it to keep no recording in a cache.
- Registration is open only while the server has no users.
- Strict per-user scoping in one repository layer; e2e tests assert that user A cannot read, write, sync or download anything of user B's (`404`).
- **JSON bodies only**, up to 512 kB (the largest entry a client can send); a form post is `400 request.invalid`. Audio and images are read as streams by their own routes.
- Background images: JPEG or PNG recognised from the bytes, at most 15 MB and 50 megapixels, re-encoded by ffmpeg (which may read only that file) into two fresh JPEGs with no metadata. Export file names are sanitized.
- **Headers on every answer:** `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy` and `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: private, no-store` (audio sets its own). No `X-Powered-By`, `Server` or `ETag`. No CORS: only the apps call the server. HSTS is the TLS proxy's. `GET /` answers `Simple Voice Diary server: OK` in plain text; any other path outside `/api` and `/healthz` gets the API's `404`.
- `/healthz` shows the exact version without signing in, because the apps need it before they sign in.
- No telemetry and no outbound calls.
- **Phones:** Android's `allowBackup: false`; on iOS the app's Documents folder is excluded from backups and keychain items are "this device only". A phone's copy of the diary never goes to Google's or Apple's servers.
- **At rest:** use host disk encryption (LUKS, ZFS native encryption). The operator has access to the files on disk; entries are protected from other users, not from the person who runs the server.
