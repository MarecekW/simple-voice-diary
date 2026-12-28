# Architecture

How the server and the apps are built, and why. What the product does is in [product.md](product.md); how devices sync is in [sync.md](sync.md).

## Engineering rules

We build this as if we will support it for ever (because we will).

1. **The least code that does the job.** Before adding a mechanism, name the simple version and what the extra machinery would buy.
2. **Maintained first-party building blocks before custom code**: the platform's or framework's own (Expo SDK, NestJS, Tauri) → widely used, maintained libraries → our own code. Custom native code only when a test proves the maintained option cannot meet a hard requirement, and the reason is written down here.
3. **Every dependency is a liability.** Each needs a one-line justification (what it does, why not first-party, maintenance). Licenses must be permissive (MIT, Apache, BSD, ISC); `npm run licenses` checks npm packages and the desktop app's crates, with justified exceptions in `scripts/license-exceptions.json` (build-time tools, a few MPL-2.0 crates inside Tauri, used unmodified). ffmpeg in the server image is GPL and only runs as a separate program. On Linux the desktop app links the system's GStreamer and WebKitGTK (LGPL), never bundles them. The license texts of everything the apps ship go into `THIRD_PARTY_NOTICES.md`, written by `npm run notices:generate` and never committed: CI writes it for every desktop build, which packs it, and attaches it to every GitHub release.
4. **Contracts are generated.** The server's OpenAPI document is the one source of truth; the TypeScript client and the desktop's Rust types are generated from it, and the check fails when the committed document drifts from the code.
5. **One sync protocol, conformance-tested.** The TypeScript engine (phone) and the Rust engine (desktop) pass the same vectors in `spec/sync/vectors/` ([sync.md](sync.md#conformance-vectors)).
6. **Design tokens are generated** for both apps (React Native theme, CSS variables, Tailwind preset) from `packages/tokens/tokens.json`.
7. **Strict everywhere:** TypeScript `strict` with `noUncheckedIndexedAccess`, type-aware ESLint, Prettier, clippy with warnings as errors, rustfmt. Warnings fail the check.
8. **Tests are part of the feature.** Server unit and e2e tests (auth, scoping, sync, uploads), the sync vectors, unit tests for the apps' rules, and a device checklist for what only a person can try.
9. **One check:** `npm run check` (format, lint, types, tests, OpenAPI and token drift, licenses, dead code, the audit gate, the desktop app's Rust build and tests). It runs on the developer's machine, in the `pre-push` hook (which refuses a push that fails it) and on every pull request (`.github/workflows/check.yml`); the workflow on `main` only builds and releases.
10. **Clear boundaries.** Server modules talk through services, never each other's repositories. App code is split into rules (pure, tested), data (database and sync) and UI. No business logic in components.
11. **No hard-coded UI strings** ([design.md](design.md#language)).
12. **Pinned, current versions.** Lockfiles are committed; Renovate proposes small, regular updates.

## Overview

```
 Phone app (Expo: Android, iOS)        Desktop app (Tauri: macOS, Windows, Linux)
 record · browse · play · admin        hotkey record · browse · play · admin
 SQLite + outbox + audio               rusqlite + outbox + audio
 TypeScript sync engine                Rust sync engine
          \__ one OpenAPI contract + shared sync vectors __/
                 HTTPS (a VPN, or a domain behind a reverse proxy)
                                      |
 ┌──────────────────────── Docker container ────────────────────────┐
 │ NestJS (modular monolith)                                         │
 │  auth · users · devices · entries · tags · sync · media · jobs    │
 │  Job runner (SQLite table) ─▶ media job (ffmpeg → .m4a, loudness) │
 │                            ─▶ purge     (trashed entries' files)  │
 └────────────────────────────────┬──────────────────────────────────┘
                                  │ volume /data (local disk)
     /data/db/diary.sqlite              /data/audio/<userId>/<entryId>/audio.m4a
     /data/uploads/ (temporary .part)   /data/users/<userId>/background-{sm,lg}.jpg
     /data/backups/
```

Both apps are complete on their own: sign-in and first-account creation, recording, browsing, playback, sync, settings and admin. A user may have only one of them.

## Repository

```
apps/
  server/        NestJS, Drizzle + better-sqlite3 (WAL), the Dockerfile for the one image
  mobile/        Expo (New Architecture, CNG) with Expo Router; plugins/ (config plugins),
                 modules/ (two local Expo modules), signing/ (the proof for the
                 Android key, no secret), scripts/ (builds, APK signing, emulator driver, sounds)
  desktop/       Tauri 2: src/ the React UI; src-tauri/ the Rust core (store, sync, recording,
                 files, tray) with crates diary-api, diary-sync, diary-audio; scripts/ (dev
                 server, self-test, window shots, tray icon)
packages/
  api-client/    TypeScript client generated from spec/api/openapi.json
  core/          TypeScript rules: the sync engine, time and time zones, the timeline,
                 playback queue and cache plan, the record gesture, crash recovery
  tokens/        design tokens → React Native theme, CSS variables, Tailwind preset
  sync-e2e/      the TypeScript engine against the real server, over HTTP
  eslint/        shared ESLint config
  typescript/    shared tsconfig
spec/
  api/           openapi.json, generated by the server (the check fails if it is out of
                 date), and contract-shapes.json, the shapes the generated clients are tested
                 against
  sync/          vectors/, the conformance vectors every sync engine passes, with their
                 schema and index
  rules/         rule cases every language's tests read: tag names, file names, backoff,
                 recovery, cache plan
docs/            these documents, screenshots
scripts/         the check, the image check, license and drift checks, versioning, the icon
```

**Tooling:** npm workspaces with Turborepo (`turbo prune` gives the server's Docker build only its own dependencies), Node 24, shared tsconfig and ESLint packages, Husky hooks, knip for dead files and unused dependencies, `min-release-age=7` in `.npmrc`. npm nests some Expo packages under `apps/mobile`, which breaks Expo Router's typed routes, so they are off.

## Server

**Validation and the contract: zod, through Nest's own pipe.** Request and response shapes are zod schemas; Nest's `StandardSchemaValidationPipe` validates bodies, queries and params, and `@nestjs/swagger` reads the same schemas for the contract. Request schemas are strict objects, so an unknown or server-owned field is refused (`request.invalid`, with the fields in `details.issues`) before application code runs. `class-validator` is not used: `class-transformer` is unmaintained.

**One error shape.** `ApiError(status, code, message, details?)` and one global filter. Framework errors get a default code by status; anything that is not an `HttpException` is logged and answered `500 internal` with no internals.

**Authentication.** A global guard on every route; routes opt out with `@Public()`. Opaque device tokens (32 random bytes) stored as SHA-256. Passwords use Argon2id through `node:crypto` (OWASP's minimum parameters, PHC strings, constant-time comparison), with no dependency. A device signed in with `readOnly` is refused every route that is not marked `@AllowReadOnly()` (`403 auth.read_only`), so a new route is closed to it until someone opens it; `test/read-only.e2e.spec.ts` tries every operation in the contract. Hashing happens before a transaction, never inside: better-sqlite3 transactions are synchronous.

**Transactions.** Every write that checks before it writes, or writes more than one row, is one `IMMEDIATE` transaction, which takes the write lock up front. That closes check-then-write races (first registration, last admin, concurrent uploads) and avoids `SQLITE_BUSY` against the `diary` CLI. Reads that must be consistent (pull, export) run in one read transaction.

**Scoping.** Repositories take the owning user's id as the first argument of every method; controllers never touch the database. `test/scoping.e2e.spec.ts` lists every operation in the contract and fails when one has no case, so no endpoint exists without a proof of how it is scoped.

**The change log** is written only by `ChangeLog.record(tx, …)`, which takes a transaction and never the database, so a log row cannot be written apart from the change it describes ([sync.md](sync.md#pull)).

**Jobs.** One in-process runner over the `jobs` table: claimed with `UPDATE … RETURNING`, one at a time, retried twice (after 10 s and 60 s), every `running` job re-queued at boot. On shutdown the ffmpeg child is killed and the job is left `running`, so the next boot runs it again: an interruption is never a failure. `PermanentJobError` fails without retrying. Periodic work (purge scan, daily snapshot, pruning) runs on the runner's tick, at most every ten minutes.

**ffmpeg for all media**, audio and background images alike (the background image endpoints, `PUT/GET/DELETE /me/background`, have no client yet), instead of adding `sharp`: the image format is sniffed from the bytes and passed explicitly, the protocol whitelist is `file`, pixels and run time are capped, metadata is dropped.

**Dependencies beyond Nest:** `@nestjs/throttler` (rate limiting), `uuid` (v7 ids), `yazl` (the export ZIP; Node has none built in). Test-only: `ajv`, `ajv-formats`.

**Tests** run the real application on a temporary directory with a clock the test controls (`t.clock.advance(ms)`) and jobs run by hand (`JobRunner.drain()`). Every response is validated against the declared contract, so an undocumented status fails the test. `npm run check:image` also runs register → upload → conversion → ranged download inside the built image, and the CLI through `docker exec`.

**The `diary` CLI** opens the database directly, so it works while the server runs and when nobody can sign in. In the container it drops to the `node` user.

Settings are stored as JSON on the user row: a new setting needs a default, not a migration.

## The API

REST under `/api/v1`; the reference is the OpenAPI document the server serves at `/api/docs` and commits as `spec/api/openapi.json`. Every authenticated request carries `Authorization: Bearer <token>` and `X-Client-Version`. Clients read entries and tags only through sync, so there are no list endpoints for them.

**Contract shapes.** Some shapes generate badly, so the contract keeps to ones every generator reads alike, and `spec/api/contract-shapes.json` with tests on both clients shows when a generator or `@nestjs/swagger` upgrade changes one. `test/openapi-rules.spec.ts` checks the rules on the committed document.

- OpenAPI 3.1, so null is a JSON Schema type (`type: [..., "null"]`): typify and the tests' ajv read the schemas as they are, and openapi-typescript generates the same types as from 3.0.
- Every operation has an explicit `operationId`; generated method names come from it.
- Integers are `z.int()`, never a bare number, which generators read as a float.
- A field is either nullable-and-required or optional, never both. Responses use nullable and required; request bodies use optional for "not sent".
- Unions are `oneOf` with a `discriminator` on one string property, `kind`, each variant declaring it as a one-value enum. A one-value enum anywhere else is a trap (adding a value later breaks older clients), so `/healthz` returns `status` as a plain string.
- Headers are documented with `@ApiHeader` and read from the request; a `@Headers("name")` parameter would emit them twice.
- `additionalProperties: false` is removed from the contract, so generated clients accept fields a newer server adds.
- **A new `kind`, or a new enum value in a response, breaks older clients** at decode time; it raises the minimum client version in the same release.

**Errors** are `{ code, message, details? }`. `code` is stable and is what clients switch on; `message` is English for logs; `details` carries data that belongs to a code.

| Code                                          | Status | Meaning for a client                                                                      |
| --------------------------------------------- | ------ | ----------------------------------------------------------------------------------------- |
| `request.invalid`                             | 400    | A client bug: the request does not match the contract. `details.issues` lists the fields. |
| `client.version_required`                     | 400    | Send `X-Client-Version`.                                                                  |
| `auth.required`                               | 401    | Signed out (revoked, disabled, password reset). Keep local data; ask to sign in.          |
| `auth.invalid_credentials`                    | 401    | Wrong username or password (or a disabled account: the answer and its timing are equal).  |
| `auth.password_change_required`               | 403    | Only `me`, `change-password` and `logout` work until the password is changed.             |
| `auth.read_only`                              | 403    | This device signed in to read only. A temporary password is changed in an app first.      |
| `auth.wrong_password`                         | 403    | The current password given to `change-password` is wrong.                                 |
| `auth.forbidden`                              | 403    | Admin only.                                                                               |
| `not_found`                                   | 404    | No such thing, or it belongs to someone else.                                             |
| `entry.deleted`                               | 409    | The entry is in the trash or purged. Drop pending changes to it.                          |
| `sync.resync`                                 | 409    | Pull again from 0 with `details.epoch`, then re-push what the server lacks.               |
| `audio.exists`                                | 409    | The entry already has a different recording.                                              |
| `audio.not_ready`                             | 409    | No stored audio yet; `details.audioStatus` says why.                                      |
| `setup.done`                                  | 409    | The server already has its first account.                                                 |
| `users.username_taken`, `users.last_admin`    | 409    | Admin operations.                                                                         |
| `audio.too_large`, `audio.too_long`           | 413    | Over the limits in `GET /auth/me` → `limits`.                                             |
| `image.too_large`                             | 413    | A background image over 15 MB or 50 megapixels.                                           |
| `audio.unsupported_type`, `image.unsupported` | 415    | Wrong content type, or not a JPEG or PNG.                                                 |
| `audio.hash_mismatch`                         | 422    | The upload was damaged in transit. Send it again.                                         |
| `mutation.reused`                             | 422    | A client bug: one mutation id used for two changes.                                       |
| `entry.too_many_tags`, `image.unreadable`     | 422    | Nothing was applied.                                                                      |
| `client.outdated`                             | 426    | "Update needed". Recording keeps working.                                                 |
| `rate_limited`                                | 429    | Too many sign-in attempts. Wait a minute.                                                 |
| `server.stopping`                             | 503    | A background image arrived while the server shut down. Send it again later.               |
| `storage.full`                                | 507    | The server's disk is full. Keep the recording and retry later.                            |
| `internal`                                    | 500    | A server bug. Retry later.                                                                |

## Audio

### Capture: ADTS AAC, mono, 48 kHz

**Two qualities:** Voice at 64 kbps (96 on Windows, its encoder's lowest) and Hi-Fi at 192 kbps, chosen on each device and kept there. A recording keeps the quality it began with. Hi-Fi is asked for, not promised: Android lowers the rate, and says nothing, to what the phone's own media profile allows, and the last of Linux's encoders (`voaacenc`) is given 160 kbps, since it falls back to 64 when asked for more. On Android both qualities use the phone's ordinary microphone (`audioSource: 'mic'`): the unprocessed one skips the phone's gain along with its noise reduction, and on a real phone recorded 20 dB quieter, near its own hiss. The ordinary one may take a long held note for noise, which is the lesser harm. The rate changes nothing on the server, which never encodes ADTS again.

Every ADTS frame carries its own header, so a file cut off by a crash plays up to its last flushed frame. A `kill -9` mid-recording loses at most the last second on every platform; a power cut can lose more, since nothing forces a flush to disk.

| Client  | Recorder                                                                                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android | `expo-audio` (`MediaRecorder`), `outputFormat: 'aac_adts'`, into the document directory.                                                                 |
| iOS     | `expo-audio` (`AVAudioRecorder`), MPEG-4 AAC into a `.aac` file, which it writes as ADTS.                                                                |
| Desktop | cpal → lock-free ring → resampled to mono 48 kHz → the system's own AAC encoder: AudioToolbox on macOS, Media Foundation on Windows, GStreamer on Linux. |

**Recovery.** Before recording starts, the app writes a marker (entry id, start time, time zone and the account it belongs to) to storage that survives a crash: the Keystore on Android, the keychain on iOS ("after first unlock, this device only", so it can be written while locked), a file on the desktop. The capture file is named after the entry id. At the next launch (and at sign-in), a leftover marker means the file is saved as it stands as an ordinary entry. A recording is only ever recovered into the account that made it, since every account on a device shares the capture folder. Recovery runs at launch only (Android forbids starting a microphone service at boot), never deletes audio and writes nothing into the entry. A recovered recording's length, until the server has measured it, is the time from its start to its file's last write; the file's size would say less, since the bit rate depends on the quality, the encoder and the sound. The rules are `planRecovery` in `packages/core/src/record/recovery.ts`, with cases in `spec/rules/recovery.json` both apps test.

**Recording state lives outside the UI** (the phone's `lib/recorder.ts`, the desktop's Rust core), so a reloaded screen or a closed window never touches a recording.

### Storage: AAC-LC in MP4 (`.m4a`), mono, 48 kHz, `+faststart`

It plays natively everywhere and seeks well. The media job:

- detects the format with ffprobe; **ADTS is remuxed without re-encoding** (`ffmpeg -fflags +discardcorrupt -i in.aac -c:a copy -movflags +faststart`), anything else is re-encoded. `+discardcorrupt` drops a truncated last frame; without it ffmpeg exits 0 and the file ends with a decode error;
- decodes the result once and requires **zero decode errors** (ffmpeg's exit code alone is not enough), reading only that file as MP4 (`-protocol_whitelist file -f mov`);
- takes the **duration from the decoded sample count** (container headers are wrong for truncated ADTS) and the **integrated loudness** (`ebur128`) from the same pass;
- reads at most 8 hours plus the duration tolerance of any upload (`-t` on the input), so a long file cannot hold the one-at-a-time queue;
- applies **no filters** to the stored audio.

The upload is deleted only after `audio.m4a` is written, verified and recorded. What decodes cleanly is the recording: a file recovered after a crash is shorter than the device meant it to be and is still kept; a large difference from the device's `X-Duration-Ms` is only logged. The pipeline test (`apps/server/test/media/pipeline.sh`) runs inside the image on every `npm run check:image`, so an ffmpeg update that breaks an assumption is caught. The image's ffmpeg is Alpine's (GPL): it runs as a separate program, and the server's code stays MIT.

### Interruptions

- **A call** that rings leaves the recording alone; one that is picked up, on the phone or in an app such as WhatsApp, ends and saves it. expo-audio cannot tell the two apart, so a local Expo module (`modules/phone-calls`) does while a recording runs. On Android it looks at the system's audio mode twice a second, which needs no permission; an app that uses a call's mode for something else, such as a voice message at the ear, ends the recording too. On iOS it asks the system not to interrupt for ringing; a call shown full screen does so all the same, and the recording ends when it rings.
- **Android:** the recording goes on when another app takes the microphone; the system gives the sound to the other one meanwhile, and that stretch is silent. A recorder that stops or fails ends the recording, which is saved.
- **iOS:** an interruption pauses expo-audio's recorder silently and expo-audio resumes it later. There is no pause, so while recording the app reads the recorder every half second and ends and saves the recording when the system recorder stops, or when the captured time falls more than two seconds behind the clock (a pause slept through while locked).
- **Desktop:** a stream that loses its device, or a change of the system's default input, continues the same file on a new stream. After five restarts within ten seconds of each other the recording is closed and kept.
- A touch cancelled by the system during a hold (the call screen, the notification shade) saves the recording.
- While playing, losing audio focus or headphones pauses playback; a short loss (a notification, a navigation prompt) resumes by itself.

### Transition sounds and loudness

Two sounds in `apps/mobile/assets/sounds/`, both cut from one recording of a real cassette deck being loaded and ejected: `tone-entry.m4a` (0.78 s, between entries) and `tone-day.m4a` (1.68 s, into another day). They are mono, 48 kHz AAC peaking at −1 dBFS with 60 ms of silence in front, so a player that starts slowly does not cut the first click. Their source and credit are in that folder's README. `apps/mobile/scripts/make-sounds.py` writes synthesized stand-ins over them if they ever have to go.

They play at half volume on a second player, in the pause between entries (the user's setting, 1 s by default and 0.6 s more between days, never shorter than the sound), and are never written into any audio file.

**Loudness matching:** each entry plays at `min(1, 10^((−20 − loudness) / 20))`. −20 LUFS is a little under where phone voice recordings sit, so most entries are touched lightly or not at all and a hot one no longer jumps out. Nothing is turned up, because players top out at volume 1.0; an entry without a measured loudness plays at full volume. The transition sounds are scaled to the same target.

## The phone app (Expo)

**Stack, first-party Expo first:** Expo Router; `expo-sqlite` (the local database and outbox, through its synchronous API); `expo-file-system` (`Paths.document`); `expo-secure-store` (through `lib/secure-store.ts`); `expo-audio` for recording and playback; React Query over the local database; i18next; NativeWind themed from the tokens. Beyond Expo's own modules: `react-native-android-widget` (the widget), `@react-native-community/datetimepicker` (the system's pickers), `react-native-toast-message` (the toast; Expo has none), gesture-handler and Reanimated.

**The database is the truth; screens read it.** The sync engine (`packages/core`) writes the local SQLite database through a synchronous driver (`expo-sqlite` on the phone, `better-sqlite3` in tests): a transaction body that cannot be async cannot await in the middle. Screens read a snapshot through one React Query key and are told when it changed; changes are coalesced, so a sync that writes fifty rows causes one re-read.

**One local database per server and user**, named `instanceId_userId`. The session (server, token, user) is in secure storage and says which database to open before any network call.

**Recording, playing and the gestures live outside React**, in module services (`lib/recorder.ts`, `lib/player.ts`, `lib/record-controller.ts`, `lib/strip-controller.ts`) with `subscribe`/`getSnapshot` for the screens. Gesture callbacks only call into these modules: they are compiled as worklets and would otherwise hold stale copies of module state.

**Rules are pure functions in `packages/core`, with tests; the phone does the I/O**: the record gesture, crash recovery, the timeline and card heights, the search, what to play, the speed-and-rewind controls, what audio to keep. Native calls stay thin and are tried by hand on a device.

**What moves is moved on the UI thread.** The playhead reads a shared value the player writes; lifting, sliding and fading are transforms and opacity, and nothing re-renders React per frame. A text is never rewritten per frame either: on Android each new text of a `TextInput` keeps the one before it alive until the stack overflows, so the recording counter is digit wheels moved by transforms. Views that appear inside a gesture's view stay mounted and fade.

**Two kinds of audio file.** The capture (ADTS, crash-safe, not seekable on Android) is uploaded and kept until the server's copy is ready and it has aged out. The stored copy (the server's `.m4a`, seekable) is fetched for the last 60 days and is what plays.

**Playback** is one player for the entry and a second for the transition sound, with the app's own queue, so the pause is a setting and the sound can be off. The step between entries is timed by how far the second player's sound (padded with silence) has played, never by a JavaScript timer, since those stop while the phone is locked. Playback needs `setAudioModeAsync({ shouldPlayInBackground: true })`, or it pauses when the app leaves the foreground. The lock screen has play, pause and seek with the app's mark; next and previous there would need expo-audio's playlist player with the sounds as playlist items.

**Sync** runs while the app is open: at start, coming to the front, when the network comes back, after a recording, and every minute in the foreground.

**Recording, the order of events.** This is what "never lose a recording" rests on.

1. **Prepare.** The entry id is chosen now and used as the file name. A prepared recorder is released when the app goes to the background and prepared again in the foreground.
2. **Before `record()`:** the crash marker is written to secure storage.
3. **On release or stop:** `stop()` in a try/catch (Android's recorder throws on a very short or broken capture), always using the path from step 1. Then the entry is created through the engine (one transaction: row and outbox item) and the marker is removed.
4. **Hashing** (SHA-256), then the engine's `audioRecorded`. If the app dies between 3 and 4, recovery finds an entry with a file and no audio record and finishes it.
5. If step 3 fails (a full disk), the marker and the file stay and recovery picks them up.

A recording stops and saves itself just under the server's limits (95 % of `limits.maxUploadMb`, or five minutes before `limits.maxRecordingSeconds`), worked out in `lib/recording-limit.ts`: Android's recorder stops at a file size, iOS's after a duration. Recording pauses playback first; the two audio modes conflict.

**Android.**

- Recording needs the `enableBackgroundRecording` plugin option, `setAudioModeAsync({ allowsRecording: true, allowsBackgroundRecording: true })` at run time, and `directory: 'document'` (the default is the cache directory). Recording runs in a foreground service of type microphone.
- The widget uses `react-native-android-widget`: Expo's own `expo-widgets` cannot open a deep link from a tap on Android, which is all this widget does. It is a deep link to `record`, which starts a locked recording, and is a still picture (3×1, 40 dp minimum height so launchers give it one row). A config plugin adds the launcher shortcut.
- Permissions: `RECORD_AUDIO`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS`. `allowBackup: false`, so the diary never goes to Google's backups.
- On Samsung phones, battery "Unrestricted" keeps sync from waiting until the app is opened; recordings are never at risk.
- The APK is built with `expo prebuild` and Gradle (`npm run build:android -w mobile`, `scripts/android.sh`) and then signed again with the app's own key (`scripts/sign-apk.sh`), which is never in the repository: it comes from `ANDROID_KEYSTORE` and `ANDROID_KEYSTORE_PASSWORD` (`.env.local`, or CI's secrets). A build without it is "Simple Voice Diary Dev" (`dev.simplevoicediary.dev`), an app of its own beside the real one.
- **The key was changed once.** Up to 0.1.5 the app was signed with Expo's debug key, which anyone has. `signing/lineage` is the proof that the new key follows it, so Android 13 and later install the update over the old app, with its data. For Android 7 to 12 the APK still carries the old signature: they update as before, and an app signed with the new key alone would need a reinstall there. In the proof the old key keeps two rights, handing over the installed data and the permission the app declares for itself (Android refuses the update without it), and none to go back. The script checks the certificate each Android version sees: the old one up to 12, `signing/certificate` from 13. In CI only the signing step has the key, never the build.
- The emulator's microphone is off-pitch: audio content is judged on a real phone.

**iOS and iPadOS** (the same app, portrait; on iPad the layout uses the window it has, nothing is enlarged):

- The native recorder is created with `{ ...OPTIONS, ...OPTIONS.ios }` (its constructor takes options unconverted, and without the AAC format it refuses a `.aac` file). The session is switched on right before `record()`: expo-audio switches it off 100 ms after any player pauses unless something plays or records, and a prepared recorder does not count. `playsInSilentMode: true` is required for recording and background audio. The length limit is `record({ forDuration })`. REC's pan is active from the touch, since iOS's pan waits for movement.
- The capture folder is `Documents/ExpoAudio` (Android: `Documents/Audio`); `audioDirectory()` is the one place that says so.
- The system shows a recording in the status bar and Control Center; there is no notification of the app's own. No widget yet (it needs an App Group, which needs a paid Apple membership).
- **Backups:** a local Expo module (`modules/backup-exclusion`, about twenty lines) sets `isExcludedFromBackup` on the Documents folder at every launch, so the diary stays out of iCloud and computer backups as it stays out of Google's. No Expo package sets the flag. Keychain items are "after first unlock, this device only", so they are never restored onto another device. A restored device starts empty and signs in again.
- When iOS resets its media services, expo-audio prepares a new recorder on the same file name, which overwrites the capture in progress. It is rare and needs a change in expo-audio's native code; check its `handleMediaServicesReset` at each expo-audio update.
- Plain `http://` servers are allowed (`NSAllowsArbitraryLoads`), with the local network prompt's reason. The entry's time is set in a sheet with the system's pickers. Each screen sets the status bar from the app's theme.
- Distribution without a paid membership: `npm run install:ios -w mobile` installs a build signed by a free team (`dev.simplevoicediary.dev`, lasts 7 days); `npm run build:ios -w mobile` writes an unsigned `.ipa` (`dev.simplevoicediary.sideload`) that anyone signs with their own Apple ID; CI attaches it to every release. `dev.simplevoicediary` is kept for a paid team. The update key opens the release page. **Install over the app, never delete it first**, or unsynced recordings are lost.

## The desktop app (Tauri 2)

One app for macOS, Windows and Linux, React in the system's web view and a Rust core. Tauri gives small installers on the system's own web view.

**Rust holds what must not be lost; the web view draws.** The store (rusqlite, the same tables and migration steps as the phone), the sync engine and its schedule, the transport and session, the recorder and every rule a recording depends on (start and stop, the limits, markers, saving before sleep, quit and sign-out, the hotkey) live in Rust, so a closed window cannot affect them. The main window hides on close and is never destroyed. The reason for the split: `packages/core`'s storage interface is synchronous on purpose, and a web view reaches a database on disk only asynchronously; keeping the diary in web storage (SQLite in WebAssembly) would put it where nothing guarantees it against eviction or an engine upgrade.

**Two sync engines.** The Rust engine (`diary-sync`) is held to the TypeScript one by the shared vectors. Running the TypeScript engine inside Rust through an embedded JavaScript runtime would mean providing `fetch`, timers and async I/O by hand, a bundling step and debugging across two runtimes; Electron would bring a Chromium per install.

**The web view reuses `packages/core`** for what is not storage: calendar, timeline, search, play queue, text rules, version compare.

**Contracts.** The API types are generated from `spec/api/openapi.json` at build time (`typify`, `diary-api/build.rs`); the app's own IPC types are exported to TypeScript (ts-rs) and drift-checked; server lists the UI only shows are typed by `@repo/api-client`.

**Playback is `<audio>` in the web view**: it plays the stored `.m4a` and the local capture, keeps the pitch at other speeds and sets the volume. WebKit starts the sound a few tenths of a second after it is told to and counts on meanwhile, so the position shown leaves the start slowly and catches up (`shownPosition`): the bar does not visibly run ahead of the sound or jump back. Playing in Rust would need a decoder per system, a resampler, a time-stretcher and a mixer. Audio reaches the web view **over loopback HTTP** (`src-tauri/src/media.rs`: axum and tower-http's `ServeDir`, which answers range requests), bound to 127.0.0.1 on a free port, every URL under a secret made at each launch, serving only the app's audio folders: WebKitGTK cannot play media from a custom URL scheme. The player is the phone's design, the step timed by a sound, not a timer.

**A capture made on this computer is not skipped through** until its stored copy exists, and its length comes from the recorder: the web engines only estimate an ADTS file's length (WKWebView) or do not know it (WebKitGTK).

**The recorder** (`crates/diary-audio/src/recorder.rs`, cpal):

- **Three threads.** The audio callback only copies the first channel into a lock-free ring (`rtrb`, two seconds deep) and never waits or allocates. A writer thread resamples to 48 kHz mono (`rubato`), measures the level and encodes, flushing frame by frame. A supervisor owns the input stream and opens the encoder, so an encoder that needs its thread set up a certain way (COM on Windows) never depends on the caller's.
- **Nothing lost silently.** Samples the ring could not take, and pieces whose write failed, are counted.
- **Following the input.** A stream that can no longer deliver is rebuilt into the same file; each stream has a generation, and a report from a replaced one is ignored. macOS: the supervisor looks at the default input every 500 ms (cpal follows the default output, not the input). Windows: WASAPI streams on the default device reroute themselves. Linux: PulseAudio's API (PipeWire answers it too) moves a stream on the default.
- **Encoders:** AudioToolbox through `ExtAudioFile` (file type ADTS) on macOS; on Linux GStreamer with the first of `avenc_aac`, `fdkaacenc`, `voaacenc` installed (the packages depend on `gstreamer1.0-libav`); Media Foundation on Windows.
- **Permission:** macOS is asked before every start, since a refused microphone there records silence, not an error. Windows' privacy switch gives exact zeros: after a second of nothing else the console says the microphone may be blocked, and recording goes on.
- `crates/diary-audio/tests/round_trip.rs` writes a tone through the encoder and decodes it with the server's flags, whole and cut mid-frame. The playback self-test (`--self-test` in a Debug build, judged by `scripts/desktop-self-test.mjs`) plays its own capture and `.m4a` quietly, at 2×, hidden and seeking; `scripts/check-desktop-linux.sh` runs both on Linux in Docker.

**The window** is built for a wide screen, never the phone's screen in a window: four columns ([design.md](design.md#the-desktop-window)). The app draws its own chrome on solid surfaces, row menus at the pointer and the few dialogs; it uses no system toolbar or sidebar.

- **What lies over the window is held in one place:** the open row menu and the dialog are state of the app, drawn over all four columns.
- **Bare keys belong to one listener** (`src/lib/keys.ts`): Space, the arrows, Return, ⌘⌫ and Escape stand aside while a field has the focus. A menu accelerator would take them from a field being typed in, so menus carry only keys that are safe in a field.
- **Strings come from the phone:** the desktop reads the phone's catalog with its own wording laid over it (`src/i18n/desktop.json`), so the two apps say the same thing the same way.
- Icons are Lucide (SF Symbols may only be used on Apple platforms); fonts are the system's.

**Files and identity.** "Simple Voice Diary" (`dev.simplevoicediary.desktop`); Debug builds are "Simple Voice Diary Dev" (`.dev`), a different app with its own folder, so a development build never shares the released app's data. Each keeps everything in its own folder in the system's local (never roaming) app-data folder: the session (`session.json`, readable only by the user), one database per server and user, captures, stored copies, recording markers and a lock file. **One instance only:** two processes sharing a folder would adopt each other's live recording.

**A recording is never lost to the app's lifecycle.** Quitting, signing out and the computer going to sleep save the recording in progress first (on Linux a logind delay lock, held while awake, holds the sleep back until then). Markers name their account, and the sweep at launch adopts only the signed-in account's files.

**Around the window:** the menu-bar (tray) mark opens a small panel of the app's own (display, one row of keys with PLAY/PAUSE for the entry in the display, REC, the trash and the pencil, and an arrow in the display that opens the diary; what to play is chosen in the window, which plays it and does what the panel asks). Under the right mouse button the mark has a system menu: open the diary, quit. On Linux, whose trays report no click, that menu is all there is, and it can record. The global hotkey is not available on Wayland, where windows also cannot place themselves.

**Per system:** Ctrl for ⌘ off the Mac; "this computer" for "this Mac"; Share… on the Mac only; Windows records Voice at 96 kbps; the Linux packages (`.deb`, `.rpm`) depend on WebKitGTK, GStreamer's codecs and PulseAudio's library. There is no AppImage.

**Signing and distribution**, unsigned on every system: CI builds the three on every push and attaches them to each release.

- **macOS:** ad-hoc signed and not notarized, as a zipped `.app`, with `NSMicrophoneUsageDescription` and the hardened runtime's `com.apple.security.device.audio-input` entitlement. An ad-hoc signature has no stable identity (macOS knows the app by the hash of that build), so the first launch needs "Open Anyway" and the microphone is asked again after each update. For the same reason the session is a file readable only by the user, not a Keychain item: the Keychain asks for the login password whenever a build reads an item a different build wrote. The token file is as exposed as the audio beside it, and tokens are revocable per device. A paid Developer ID removes all three without code changes. Development builds are signed with an Apple Development certificate (`APPLE_SIGNING_IDENTITY="Apple Development"`), which keeps the microphone grant across rebuilds.
- **Windows:** an NSIS installer, which SmartScreen warns about.
- **Linux:** `.deb` and `.rpm`.
