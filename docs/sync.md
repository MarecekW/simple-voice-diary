# Data and sync

The server's tables, the sync protocol, the rules both client engines follow and how the conformance vectors hold them together. Changing any of it follows the `changing-sync` skill: the vector first, then both engines.

## Tables

**Ids** are UUIDv7. **Entries get client-generated ids** (created offline); users, devices and jobs get server-generated ones. Nothing orders by id or trusts its timestamp. Ids are lower-case on the wire, and the server lower-cases entry and mutation ids on arrival. An entry, device or user id in a path must be a UUID, or the answer is `400`. **Timestamps** are UTC ISO-8601 with milliseconds; **time zones** are IANA names, stored in their canonical spelling.

**users:** `id, username (unique, lower-case), display_name, password_hash (Argon2id), must_change_password, role (admin|member), settings (json: timezone, playback_gap_ms, transition_sounds, loudness_matching, theme, background_version), created_at, updated_at, disabled_at`.

**devices:** `id, user_id, name, platform (android|ios|macos|windows|linux), client_version, token_hash, read_only, created_at, last_seen_at, revoked_at`.

**entries:**

| column                   | type                                                     | owner                     | notes                                                                   |
| ------------------------ | -------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------- |
| id                       | uuid pk                                                  | client                    |                                                                         |
| user_id                  | uuid fk                                                  | server                    |                                                                         |
| pinned_at, pinned_tz     | ts, text                                                 | client                    | the timeline position and the zone the entry belongs to                 |
| pinned_local_date        | date                                                     | server-derived            | from `pinned_at` and `pinned_tz`; decides which day the entry is in     |
| recorded_at, recorded_tz | ts, text                                                 | client, set once          | the device clock when recording started                                 |
| title, note              | text null                                                | client                    |                                                                         |
| audio_status             | `awaiting_upload` \| `processing` \| `ready` \| `failed` | server                    |                                                                         |
| audio_duration_ms        | int null                                                 | server                    | measured by decoding the stored audio                                   |
| audio_loudness_lufs      | real null                                                | server                    | integrated loudness; used only by players                               |
| audio_size, audio_sha256 | int, text null                                           | server                    | of the stored audio; clients verify downloads                           |
| upload_sha256            | text null                                                | server                    | the accepted upload (idempotency)                                       |
| upload_duration_ms       | int null                                                 | server                    | the client's `X-Duration-Ms`, compared with the measured duration       |
| version                  | int                                                      | server                    | incremented on every change                                             |
| created_at, updated_at   | ts                                                       | server                    |                                                                         |
| deleted_at               | ts null                                                  | client (DELETE / restore) | in the trash while set                                                  |
| purged_at                | ts null                                                  | server                    | purged for good; the row stays as a tombstone so the id is never reused |

**tags:** `user_id, name_norm, name, color null, updated_at`, keyed by `(user_id, name_norm)`; there are no tag ids. `name_norm` is NFC → Unicode lower-case (in code: SQLite's `lower()` is ASCII-only) → trimmed and whitespace-collapsed. Diacritics are kept (`Ľubo` ≠ `Lubo`). `name` is the display form from first use. A row exists while an entry uses the tag. The rules are cases in `spec/rules/tag-names.json` that the server and both apps pass.

**entry_tags:** `entry_id, name_norm, position`, sent to clients as `tags: [name_norm]` inside the entry snapshot, in the order of `position`. The order belongs to the entry; the first tag with a colour gives the entry its colour.

**applied_mutations:** `user_id, mutation_id, created_at`: pushes already applied, so a retry is a no-op. Pruned after 90 days.

**changes** (the sync log): `seq integer pk autoincrement, user_id, entity (entry|tag|settings), entity_id, created_at`, indexed by `(user_id, seq)`. It records only that an entity changed; a pull sends the entity's state at the time of the pull. **Every change row is written in the same transaction as the change it describes**, job runner included; with SQLite's single writer, seq order is commit order.

**jobs:** `id, type (media|purge), entry_id, user_id, status (queued|running|done|failed), attempts, run_after, locked_at, last_error, created_at, updated_at`, with a partial unique index on `(entry_id, type)` while queued or running, so retries never duplicate a job. Done jobs are deleted after seven days; failed ones stay (the admin page counts them, and `last_error` is their only record).

**meta:** `min_client_version`, `instance_id`, `sync_epoch`. Drizzle tracks the schema version.

## Entries: push

`PUT /api/v1/entries/:id` with `{ mutationId, fields?, tagsAdd?, tagsRemove?, tagsOrder? }`, answered with `{ entry }`, the full current snapshot.

- **Last write wins per field.** Fields are applied in arrival order, with no base version and no conflict copy. The same field edited on two offline devices ends with the value pushed later.
- **Idempotent by `mutationId`**, a UUID made when the outbox item is created. A mutation already applied changes nothing and returns the current entry, so a lost response and a retry can never overwrite a newer edit or re-add a removed tag. A mutation id belongs to one entry and one operation; reusing it for another answers `422 mutation.reused`.
- An unknown id is created (the client's id makes creation idempotent). `recordedAt`/`recordedTz` are set on creation; sent again with another value they are ignored.
- **Tags are deltas.** `tagsAdd` and `tagsRemove` apply as set union and difference, so two offline devices adding different tags both win. `tagsAdd` carries each tag as typed (trimmed), so the server takes the display name from first use; `tagsRemove` carries normalized names. An added tag goes to the end.
- **The order is a wish, not a list of tags.** `tagsOrder` carries normalized names and is applied after the deltas: the entry's tags it names come first, in its order, then the others as they stood. It never adds or removes a tag, so an order made on one device cannot undo what another device did to the tags. The later order wins.
- Server-owned and server-derived fields are refused. At most 30 tags (`422 entry.too_many_tags`, nothing applied). Timestamps must be real dates (30 February is refused, not rolled over). Titles and tags may not contain control characters or direction overrides; notes may contain line breaks and tabs. Lengths: 80 characters for a name, 30 for a tag, 20,000 for a note, told to clients in `GET /auth/me` → `limits`.
- **One immediate transaction, checked in this order:** mutation already applied → current entry; the id belongs to another user → `404`; purged or in the trash → `409 entry.deleted`; then apply. A mutation that changes nothing bumps no version and logs no change.
- A purged entry keeps a **tombstone**: every later write to its id (edit, upload, restore, delete) answers `409 entry.deleted`, so an old device or a resync can never bring it back. An unknown id without the four time fields needed to create it answers the same.

`DELETE /api/v1/entries/:id?mutationId=…` moves an entry to the trash (a trashed entry keeps its first `deleted_at`); `POST /api/v1/entries/:id/restore` with `{ mutationId }` takes it out. Both answer `{ entry }` and record their mutation ids like a push: they are not naturally idempotent, since a delete retried after another device restored the entry would trash it again.

**Purge**, after `TRASH_RETENTION_DAYS`, in one transaction: recheck that the entry is still past retention, set `purged_at`, clear title, note and tags, drop tags that lost their last use, delete the entry's other jobs, log the changes. Files are removed after the commit. From then on the entry syncs as a `delete`.

**The snapshot** everywhere (writes, pull, export): `id`, `pinnedAt`, `pinnedTz`, `pinnedLocalDate`, `recordedAt`, `recordedTz`, `title`, `note`, `tags`, `deletedAt`, `audioStatus`, `audioDurationMs`, `audioSize`, `audioSha256`, `audioLoudnessLufs`, `version`, `createdAt`, `updatedAt`.

## Tags

- A tag comes into existence by being added to an entry; there is no create call.
- The name travels in the body, never the path (a `/` in a name breaks behind some proxies).
- `POST /tags/color` `{ name, color }` sets or clears a colour. Colours are token names: five pale (`sage`, `sky`, `lavender`, `peach`, `sand`) and five strong with light text (`forest`, `ocean`, `violet`, `rust`, `gold`), so every client draws the same one.
- `POST /tags/rename` `{ from, to }` renames a tag on every entry; renaming onto an existing tag merges them, and the existing one's display name and colour win. A renamed tag keeps its place on each entry; of two merged ones, the place nearer the front is kept. A new name may not contain control characters; an existing tag is found by whatever name it has.
- `POST /tags/delete` `{ name }` removes a tag from every entry.
- Rename and delete are online only (not queued), and each affected entry logs a change.

## Audio upload

`PUT /api/v1/entries/:id/audio`: a streamed body (`audio/*` or `application/octet-stream`, else `415 audio.unsupported_type`) with `X-Content-SHA256` and `X-Duration-Ms`.

- Streamed to a unique `/data/uploads/<entryId>.<requestId>.part` while hashing and enforcing `MAX_UPLOAD_MB` (`413 audio.too_large`, from `Content-Length` and while reading). The JSON body parser never sees it; the server waits up to an hour for one request, for slow links.
- An `X-Duration-Ms` more than a tenth over 8 hours is refused before reading (`413 audio.too_long`): a recovered recording's length is an estimate, which may run high.
- Hash mismatch → `422 audio.hash_mismatch` (the client sends it again). The same content already accepted → `200`. Different content once audio exists → `409 audio.exists`; after a failed conversion any upload is accepted and converted again. A full disk → `507 storage.full`. A dropped connection records nothing.
- Audio for an entry in the trash is still accepted: never lose a recording.
- The accepted upload is renamed to a content-addressed file (`<entryId>/upload-<sha>.aac`) before it is recorded, so concurrent uploads with different content can never leave the wrong file. Then `audio_status = processing`, a `media` job is queued, a change is logged, and the answer is `{ entry }`.
- Before converting, the media job waits for room for the larger of twice the upload and what a re-encode of its probed length would make. Before recording its result it checks that the entry still exists, is not purged and has the same upload, or discards its output. A failed job is retried twice; then `audio_status = failed`, and uploading again is allowed. A conversion interrupted by a restart is not a failure.
- A client learns that audio is ready only through a pull (`entry.upsert` with `audioStatus: "ready"`). `GET /entries/:id/audio` before that answers `409 audio.not_ready`; after, it serves the `.m4a` with range requests and `Cache-Control: private, max-age=31536000, immutable` (`private, no-store` for a device signed in to read only).

## Pull

`GET /api/v1/sync/changes?since=<seq>&epoch=<epoch>&limit=500`:

```json
{
  "epoch": "b1f4…",
  "changes": [
    { "kind": "entry.upsert", "seq": 812, "data": { "…": "snapshot with tags" } },
    { "kind": "tag.delete", "seq": 813, "name": "ľubo" }
  ],
  "nextSince": 813,
  "hasMore": false
}
```

- Each item has one `kind`: `entry.upsert`, `entry.delete`, `tag.upsert`, `tag.delete` or `settings.upsert`.
- Only the user's own changes, as full snapshots read in the same transaction as the scan. Items describe current state, not the logged operation: an entry purged since, or a tag whose row is gone, is a `*.delete`. Several rows for one entity in a page collapse into one item carrying the entity's highest seq.
- `nextSince` is the highest seq scanned; an empty page answers `nextSince = since`. `hasMore` comes from reading `limit + 1` rows; `limit` is 1–500. The first sync sends `since=0` and no epoch.
- Trashed entries sync as upserts with `deletedAt` set; purged entries as `delete`.
- **Resync:** when the epoch differs, a cursor above 0 comes without an epoch, or `since` is beyond the end of the log, the server answers `409 sync.resync` with the current epoch in `details.epoch`. The client pulls from 0 with the new epoch and re-pushes every local entry the server does not have or has without audio. The epoch changes when the operator runs `diary reset-sync-epoch` after restoring a backup.

**Settings** change online only (`PATCH /me/settings`, last write wins per key) and reach other devices as `settings.upsert`. `backgroundVersion` is server-owned and never repeats.

## Time

- `recordedAt` is the device clock when recording starts; the server also stores `createdAt`. An entry sent days later is normal. One whose `recordedAt` is more than 24 hours ahead of the server's clock when it is created is logged (`entries.clock_ahead`) and kept as it is.
- **Day membership** is `pinnedLocalDate`: a note recorded at 23:30 in Lisbon belongs to that Lisbon day from any zone.
- The time column shows the entry's local time in `pinnedTz`, with no zone ([product.md](product.md#browsing)).
- New entries take the device's current zone. Pinning in the future is allowed up to the year 2100.

## The client engines

The TypeScript engine (`packages/core/src/sync`, the phone) and the Rust engine (`apps/desktop/src-tauri/crates/diary-sync`, the desktop) follow the same rules.

- **The outbox.** Every local change is written to the outbox in the same transaction as the local data, so the UI updates at once. Unsent edits to one entry **coalesce** into one item with one `mutationId`. For tags the last operation on a tag wins: an add followed by a remove stays a remove (dropping both would lose the remove if another device had added the tag), so a tag is never in both lists of one request. Of several orders the last one is sent, with the tags the device shows at that time. Adding a tag back whose removal was not sent yet also sends the order, as the server still has the tag in its old place.
- **A sync is push, then pull, then upload audio**; a request that fails ends it. Each can also run alone, as real triggers do (a timer pulling while an item waits for a retry). Triggers: app start, coming to the front, the network coming back, after a recording, every 60 s in the foreground; the desktop keeps running in the menu bar.
- **Is the server there?** Before each sync the client asks `GET /healthz` (answered within 4 s or not at all) and then knows one of three things: reachable; the device is offline; the device is online but the server does not answer (down, or the VPN to it is off). While it cannot be reached nothing else is tried, and the client waits longer each time before asking again by itself: 15 s, 30 s, 1, 2, then 5 minutes (`spec/rules/backoff.json`). Coming back to the app, the network returning, or a sync the user asks for tries at once. Neither state is an error.
- **Concurrency.** `apply` waits only for other database writes, never for the network: saving a recording never blocks behind a slow upload. Network operations never overlap, and they resolve when a request fails or is refused; they reject only for a bug.
- **Push.** An item is marked `sent` in a committed write before it is sent; a sent item is frozen and retried with the same `mutationId`, and a later edit becomes a new item. Items for one entry go in order.
- **Pull.** Each page is applied, unsent fields, tag deltas and the unsent order are re-applied on top, and the cursor advances, in **one transaction per page**. A failed page leaves the cursor where it was. The local tag table gains rows only from what the server sends; an entry may name a tag the device does not know yet, shown by its normalized name.
- **Audio** lives in app-private persistent storage, never a cache directory. Uploads skip entries the server has not confirmed (`version` 0), are never started twice for one file, and back off like any item. A capture is deleted only after the server reports `ready` **and** the cache plan allows it (`spec/rules/cache-plan.json`: the last 60 days and whatever is played are kept).
- **Deletes and restores.** A pending local delete behaves like a pending field: a pull that brings the entry back live does not undo it. An unsent delete and an unsent restore cancel, but never the pending create.
- **Signing in as another user** switches to that user's database. Nothing of the previous user is shown or sent, and all of it is there when they sign in again.

**Errors by code.** One bad item never stops all sync.

| Server answer                                                          | The engine                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| network error, `500`, `507 storage.full`, `429`, `400 request.aborted` | Keeps the item and retries with backoff (10 s, 1 min, 5 min, then every 15 min).                                                                                                                                                                                                  |
| `401 auth.required`                                                    | Signs out, keeps everything, stops.                                                                                                                                                                                                                                               |
| `403 auth.password_change_required`                                    | Says "change your password", keeps everything, stops.                                                                                                                                                                                                                             |
| `426 client.outdated`                                                  | Says "update needed", keeps everything, stops. Recording still works.                                                                                                                                                                                                             |
| `409 sync.resync`                                                      | Pulls from 0 with the new epoch, then queues a full re-push (fields, tags, audio) of every local entry the server did not return, ordered by `recordedAt`, then `id`. Unsent local changes are re-applied on top; an entry the server has without audio is re-sent as audio only. |
| `409 entry.deleted` on an edit                                         | Drops that edit. **Never deletes the local entry or its audio**: only a pulled `entry.delete` does. A later restore item is kept.                                                                                                                                                 |
| `409 audio.exists`                                                     | The server has a different recording: the local file is kept for good, flagged as a conflict, never marked uploaded and never evicted.                                                                                                                                            |
| `400 request.invalid`, `422`, `413`, `415`                             | The item is **parked** and reported. Only later items for the same entry wait behind it.                                                                                                                                                                                          |

A pulled `entry.delete` (a purge) removes the entry, its outbox items and its audio record.

## Conformance vectors

A vector (`spec/sync/vectors/<name>.json`, format in `spec/sync/vectors.schema.json`) is fixed inputs, an initial local state and steps; after each step the runner compares the engine's state with what the step expects. `spec/sync/vectors.index.json` lists the vectors every runner must find. TypeScript runs them in `packages/core/src/sync/vectors.spec.ts`, Rust in `diary-sync/src/vector_runner.rs`; `packages/sync-e2e` also runs two TypeScript engines against the real server over HTTP.

- **Fixed inputs:** `clock` (the only time the engine sees) and `mutationIds` (used in order whenever the engine creates an outbox item). Entry ids are given by the actions.
- **Local state:** `user`, `auth` (`signedIn`, `signedOut`, `passwordChangeRequired`, `outdated`), `cursor` (`since`, `epoch`), `entries` (`version` 0 until confirmed), `tags`, `outbox` (each item `sent` or not, possibly `parked`), `audio` (`pending`, `uploaded` or `conflict`).
- **Steps** are a local action (`createEntry`, `editEntry`, `deleteEntry`, `restoreEntry`, `audioRecorded`, `signIn`) or a network operation (`push`, `pull`, `uploadAudio`, `sync`).
- **The engine interface** they assume: `load`, `apply(action)`, `push`, `pull`, `uploadAudio`, `sync`, `snapshot` (`packages/core/src/sync/engine.ts`).

**Matching, the same in every runner.**

- **Scripted server:** each rule answers one request with that method and path; rules for the same request line are used in order. A request with no rule, or a rule never used, fails the step. Replies match requests, never steps.
- **Requests:** exactly the listed requests, in any order unless a `before` pair demands one. The query is exact; listed headers must be present (names case-insensitive); the JSON body is exact, and no listed body means no body.
- **State:** only what a step lists is checked. `entries` lists partial entries and the set of ids must match; `outbox` is exact and ordered; `tags` and `audio` are exact and unordered; `tags`, `tagsAdd` and `tagsOrder` compare in order, `tagsRemove` as a set; empty `fields`, `tagsAdd`, `tagsRemove` and `tagsOrder` equal absent.

**Wire details the vectors pin:** a push sends `fields`, `tagsAdd`, `tagsRemove` and `tagsOrder` only when non-empty; every pull sends `limit=500`; the first sends `since=0` and no epoch; an upload sends `Content-Type`, `X-Content-SHA256` and `X-Duration-Ms` (the body is not part of the vector).

A change in a vector's meaning changes every runner in the same commit; a new kind of step or state changes the schema and both vector models with the same meaning.

## Versions

- Everything is under `/api/v1`. `GET /healthz` answers `{ status, version, apiVersion, minClientVersion, serverTime }` without signing in: the apps need it before they sign in.
- **One version** covers the server and both apps (`scripts/version.mjs`): a server and an app of the same number belong together, and an app can tell from the server's version alone what to say.
- Clients send `X-Client-Version` (missing or malformed: `400 client.version_required`). Older than the server's minimum → `426 client.outdated`; the app says "Update needed" on its Sync page and in Settings, with a key to the releases page. The minimum is part of the release (`npm run version:bump -- … --set-min`) and the server applies it at every start.
- Each app has a minimum server version too (`--needs-server`): with an older server it sends nothing and says "Server too old".
- A server newer than the app means a newer app exists: Settings announces it with the version and a key to the release, and the Sync page says it in one line. Either case puts an accent dot on the way to Settings.
- **Recording keeps working in every case**, and nothing on the device is lost. Every local schema change is a new step in the apps' migrations (`packages/core/src/sync/store.ts`, `diary-sync/src/store.rs`), which run in order from any older version; a shipped step is never edited.
- Server migrations (Drizzle) run at boot after a snapshot of the database ([self-hosting.md](self-hosting.md#the-image)).
