---
name: cutting-releases
description: Cutting a release of Simple Voice Diary — bumping the one version (server image, APK, iOS app, desktop app) with npm run version:bump, raising the minimum app version (--set-min) or the minimum server version (--needs-server), and what CI does with a bump on main (tag, GitHub release with the APK, the iOS .ipa and the desktop packages, image promotion). Use when bumping or setting the version, when MIN_CLIENT_VERSION or MIN_SERVER_VERSION should change, when a release failed half-way, or to move `latest` back with promote.yml.
---

# Cutting releases

## The contract

**A version bump merged into `main` is the release.** No bump, no release.

One version covers the server image, the phone app and the desktop app (its `package.json`, which `tauri.conf.json` reads, the Cargo workspace and our crates' lines in `Cargo.lock`): a server and an app of the same number belong together. Every push to `main` builds the image as `edge` and `sha-<commit>`, and the desktop app for macOS, Windows and Linux (the run's artifacts); only a version that has no `v<version>` tag yet is released.

Promotion is not deployment: a running server moves when its operator changes the image tag it runs.

## The script

```bash
npm run version:bump                        # the version, every place it is written, both minimums, usage
npm run version:bump -- patch               # 0.1.1 → 0.1.2
npm run version:bump -- minor --set-min     # 0.1.1 → 0.2.0, and the oldest app accepted with it
npm run version:bump -- set 1.0.0
node scripts/version.mjs check              # every place agrees (part of npm run check)
```

It writes the version into `apps/server/package.json`, `apps/mobile/package.json`, its three entries in `package-lock.json`, `apps/server/src/version.ts`, `apps/mobile/app.config.ts` (which derives the phone's build number, `major·10000 + minor·100 + patch`; minor and patch stay under 100), and the desktop app's places listed above. Then it regenerates what carries the version (`spec/api/contract-shapes.json`, `spec/api/openapi.json` and the TypeScript client) and lists what helps to choose the minimums: the server's migrations, the API changes and the changed sync files since the last release tag. It cannot see a server that answers differently in the same shape, such as a new error code. Commit all of it together.

The flags go after `--`; npm 12 refuses one before it, and the script does when npm 11 took it for itself.

## The two minimums

Raised only when asked, to the new version:

| Flag             | Sets                                                                                                                                          | Effect                                                             | Use it when                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `--set-min`      | `MIN_CLIENT_VERSION` in `apps/server/src/version.ts`                                                                                          | The server answers older apps `426`; they say "Update needed".     | The apps must understand something new: a changed answer or rule an older app would get wrong.        |
| `--needs-server` | `MIN_SERVER_VERSION` in `apps/mobile/src/lib/release.ts` and `MIN_SERVER_VERSION` in `apps/desktop/src-tauri/crates/diary-api/src/release.rs` | The apps send nothing to an older server and say "Server too old". | The apps rely on something new on the server: a new endpoint, field or behaviour they call or expect. |

**iOS is sideloaded:** each release carries an unsigned `.ipa` that iOS users sign with their own Apple ID (Sideloadly, AltStore; README). A `--set-min` leaves them unable to sync until they install the new one: say so in the release notes.

Neither stops recording: an app that may not sync keeps everything on the device, and must sync it after it is updated, from any older version (`CLAUDE.md`, "Nothing recorded is lost to an update"). Raise a minimum only when it is needed; an additive server change needs neither. A `--set-min` shuts out every client that sends an older `X-Client-Version`, companions with a read-only sign-in included. The script refuses a version below a minimum that is not being set with it.

## What CI does

`.github/workflows/build-and-release.yml`, on every push to `main`:

| Job       | What                                                                                                                                                                                                                                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image`   | Builds `apps/server/Dockerfile` for amd64 and arm64, pushes `ghcr.io/<repo>:edge` and `:sha-<commit>`.                                                                                                                                                                                                                 |
| `detect`  | `version.mjs check`, then: does tag `v<version>` exist? If so, it stops.                                                                                                                                                                                                                                               |
| `notices` | On every push: `npm run notices:generate` after a full `npm ci --ignore-scripts`, kept as the `notices` artifact (`THIRD_PARTY_NOTICES.md`, never committed).                                                                                                                                                          |
| `apk`     | `npm run build:android -w mobile -- unsigned`, then `sign-apk.sh` with the app's own key in a step of its own (the secrets `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`); it fails without them, or if the certificate is not `apps/mobile/signing/certificate`.                                          |
| `ipa`     | `npm run build:ios -w mobile` on an `xcode-27` runner: the unsigned `SimpleVoiceDiary.ipa` (`dev.simplevoicediary.sideload`). Xcode's compiled files are kept from one release to the next; if they are ever damaged, `gh cache delete` the `ipa-…` entry and run the failed jobs again.                               |
| `desktop` | On every push, not only a release, after `notices` (the file is a bundle resource): macOS (universal, ad-hoc signed, entitlement checked, `Simple.Voice.Diary.app.zip`), Windows (the NSIS installer) and Linux (`.deb`, `.rpm`).                                                                                      |
| `release` | Notes from the commit subjects since the previous `v*` tag, with the count of new migrations; `gh release create v<version>` with the APK, the `.ipa`, the desktop packages and the notices; then promotes the image. It waits for every other job, `image` included, so `sha-<commit>` exists before it is re-tagged. |

Promotion re-tags this commit's `sha-<commit>` image as `<version>`, `<major>.<minor>` and `latest`; it never builds. The release is created before the promotion, so `latest` never names a version without a release; re-running the failed jobs of a released version replaces its files and promotes again (re-running all jobs does not: a fresh `detect` finds the tag and skips the release).

The release notes are the commit subjects, so keep them readable (Conventional Commits).

**`.github/workflows/promote.yml`** (run by hand, `gh workflow run promote.yml -f version=0.1.1`) points a released version's image tags at the commit its tag names. Use it to repair a release whose promotion was cut short, or to move `latest` back to an older version.

## Checklist

1. Decide the bump (patch, minor, major) and whether either minimum must move (above).
2. `npm run version:bump -- <patch|minor|major> [--set-min] [--needs-server]`, and read its list of changes: if a minimum must move after all, run it again as `set <the same version>` with the flag.
3. Check the upgrade path: can an app of any older version, holding days of unsent recordings, update straight to this one and sync them? (New local migrations appended, never edited; the outbox an older app queued still accepted.) If not, the release needs a stepping stone: say "update to X first" at the top of the PR and the release notes, and raise `--set-min` / `--needs-server` so the apps say so too.
4. Update what the release makes untrue: `docs/sync.md` "Versions" if the compatibility rules changed, the README and `docs/self-hosting.md` if installing or settings changed.
5. Stage everything (the drift check compares with what is staged), `npm run check`, then commit, e.g. `chore(release): 0.1.2`, on the feature branch.
6. **Ask the maintainer before pushing.** Push the branch and open a PR **titled after what it brings, never after the version**: `feat: record in Hi-Fi quality`, not "Simple Voice Diary 0.1.8". The squash merge makes the title the commit that GitHub shows beside every file it touched, and a line of the release notes. The maintainer reviews it and squash-merges it, and that merge is the release. Never push to `main`.
7. Follow the run: `gh run list --workflow build-and-release.yml`, `gh run watch <id>`.
8. On the server: if the release notes count migrations, back up `/data` first (the server also snapshots the database before migrating). Then point it at `ghcr.io/marecekw/simple-voice-diary:<version>` and restart. Then install the new APK, `.ipa` (over the old one) and desktop app.
