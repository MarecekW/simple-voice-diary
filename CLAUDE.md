# Simple Voice Diary — Contributor and Agent Guide

A self-hosted voice journal: a NestJS server in one Docker image, a phone app (Expo: Android, iPhone and iPad) and a desktop app for macOS, Windows and Linux (Tauri 2). Open source under MIT.

## Where things live

- `docs/product.md` — what the app does, its principles and what is out of scope. Read the relevant part before working on anything.
- `docs/architecture.md` — how the server and both apps are built, and why.
- `docs/sync.md` — the tables, the sync protocol, the engines' rules and the conformance vectors.
- `docs/design.md` — the look, the principles and both apps' layouts.
- `docs/self-hosting.md` — running the server, configuration, logs, security.
- `REVIEW.md` — what a review looks for; `.claude/agents/reviewer.md` runs it.
- `.claude/skills/` — procedures, loaded when the task matches:
  - `cutting-releases` — the one version, `--set-min` / `--needs-server`, what CI does with a bump.
  - `adding-an-endpoint` — a server route from zod schema to both apps, with its scoping test.
  - `changing-sync` — vectors first, then every engine, and how to run each.

## Workflow for larger changes

1. **Plan.** Goal, decisions with a recommendation, steps with a check each, exit criteria. A plan is a working document: keep it in the pull request's description or a local file, never committed.
2. **Review the plan.** Spawn the `reviewer` agent with the plan and the files it touches, not conclusions. Fold in its findings; say what was not accepted and why.
3. **Implement.** One commit per step, `npm run check` green before each. Keep the docs, this file and the skills true as you go.
4. **Review the result.** A fresh `reviewer` agent on the change's commits. Fix the "must fix" findings.
5. Report what was built, what the reviews found, and what is still open.

Decisions about product behaviour, anything users see, spending money or publishing are the maintainer's: put them with a recommendation. Everything else is decided, recorded and reported. Ask when a product decision isn't covered by the docs; don't guess.

Work on a branch; the maintainer squash-merges pull requests on GitHub. Never push to `main`, and never push without the maintainer's approval: commit locally.

Testing on devices: the Android emulator for most things; a real phone for anything about audio content (the emulator's microphone is off-pitch).

## Working rules

- **Keep the docs true.** When a decision changes, update the doc that states it in the same piece of work. Docs say what is, in the present tense.
- **Least code first.** Name the simple version before adding machinery. There is no web app, no transcription and no drafts; don't add them unasked. Simple never means silently wrong: a fix that turns a visible bug into a hidden one is no fix.
- **Reuse before you add**, in plans as in code. Before a new field, column, helper, hook, component or endpoint, search all three apps for what already stores, computes or draws it, and see how the neighbours get the same kind of value. A stored copy of something derived elsewhere is a second truth that drifts.
- **Stay at the standard level.** Build with what the project already has: Drizzle's query builder, the keys and panels in `components/ui/` and the desktop's `ui/`, the generated tokens, the shared helpers. Dropping below them (raw SQL, a hand-set size or colour on a kit component, a hand-rolled fetch) needs a reason the standard one can't serve, said in a short comment.
- **No compatibility code for our own past.** Nothing stays only for an older shape of this code: change every caller instead. Stored and wire data are the exception: apps in the field talk to servers of other versions and keep data written by older builds, so an API change is additive, or it ships with `--set-min` or `--needs-server` (`cutting-releases`).
- **A refactor keeps behaviour.** Moving or merging code keeps what each caller does today (errors, i18n keys, validation, order). List what differs; fix real defects openly, never in passing.
- **Comments: none that restate the code.** Comment only the why the code can't say: a reason, an invariant, a trap. Short and plain, never an essay; a file header only when the file has a lifecycle, an invariant or a trap to tell. A comment states what is: never what the code used to do or why an older way was wrong (that is the commit message's). No comment, API description, script or data file points at a document (`docs/`, this file, a plan): say the reason in its own words. `scripts/no-pointers.mjs` enforces it.
- **Never comment your way past a defect.** A comment that explains why known-wrong behaviour is acceptable ("harmless in practice", "no client sends this") is a decision hidden in code: fix it, or put it to the maintainer. A reason must rest on something that breaks when it stops being true: a test, a type, a guard. "No app sends this today" is not one; the API is a surface of its own.
- **First-party and maintained packages before custom code.** Custom native code only when a test shows the maintained option can't do it, with the reason in `docs/architecture.md`. Every new dependency needs a one-line justification (what it does, why not first-party, maintenance); `npm run licenses` refuses one without a permissive license.
- **Contracts are generated.** Never hand-write API types in a client; regenerate from `spec/api/openapi.json` (`adding-an-endpoint`).
- **Sync engines, one behaviour.** Any sync change lands in the shared vectors (`spec/sync/vectors/`) first, then in both engines: TypeScript (the phone) and Rust (the desktop) (`changing-sync`). The rules the engines share (tag names, backoff, recovery, the cache plan, file names) are cases in `spec/` that every language's tests read.
- **Every page that shows server data can be pulled down to refresh** (`lib/use-refresh.tsx`); long pages are split into tabs (`components/ui/tabs.tsx`).
- **Nothing recorded is lost to an update.** A phone may record for days while the server refuses it, and a user may jump many versions at once. So: every local schema change is a new step in the apps' migrations (`packages/core/src/sync/store.ts` `MIGRATIONS` and `diary-sync/src/store.rs` `MIGRATIONS`), which run in order from any older version; a shipped step is never edited or dropped; unsent entries, the outbox and recordings on the device are carried over, never cleared; whatever an older app queued must still sync after the update (the server accepts it, or the app converts it before sending). If a release cannot be reached safely from some older version, its notes and its PR say so first: "update to 0.5.5 first, then to 0.6.0".
- **No hard-coded UI strings.** English only for now, but everything goes through the i18n catalogs.
- **Product rules that are easy to break by accident:** stored audio is never modified (volume and speed are player-only); the app never generates or suggests titles, tags or speech; one user can never see another user's data (`404`, not `403`).
- **Design** (`docs/design.md`): warm colours and hard keys with an industrial visual language (MikroTik RouterOS 7, Fanuc controls): flat solid panels, crisp borders, small radii, dense lists, large primary controls, state always visible. Don't copy macOS's look (no glass panels, no vibrancy); blur used for depth is fine. The app responds visibly to every input (a live waveform while recording) and feels instant. `apps/mobile/src/components/ui/button.tsx` is the model for keys.
- **Recording interaction:** hold REC to record, release to save; a hold under one second saves nothing; **there is no pause** (a break is a new entry). While recording, a panel covers the lower part of the screen and the held key is a joystick: left to the trash, up to the lock, right to the pencil (save and open the entry). **A target acts only when the finger lets go on it**; sliding onto it only lights it. BACK above NEXT works the same way; a speed key is kept when the finger lets go on it, and a rewind key acts as the finger arrives on it. The record control is a squared red hard key in the middle of the deck.
- **The phone follows the phone voice recorders** (iPhone, Samsung): one endless timeline, newest first, with day headings and a date scrubber; a tap on an entry plays from it (on the playing one: pauses it), a hold brings it to the front of a darkened list with its actions under it; the entry being recorded shows at the top in red. The bottom is a hi-fi deck after Sony stereos: a display window that is always there and the keys PLAY/PAUSE, STOP, REC, NEXT, MORE.
- **The desktop app is a desktop app, not the phone in a window.** Same rules and look, its own layout: a wide window of four columns (rail of places, the place, the inspector, the console that is always there), everything used often in front as a key, menus at the pointer, a keyboard and menu-bar menus for everything. When something moves from the phone to the desktop, port the behaviour and design the layout again.
- **The app writes nothing into the user's fields.** No generated titles, notes or tags. A recording cut short by an interruption is saved as it stands and nothing is said about it; a discarded recording is gone, with no undo.
- **A row with more than one action keeps them behind three dots** (`components/ui/sheet.tsx`, `RowMenu`): coloured by what they do, and never asking twice, except deleting an entry: its key asks once more in place ("Again to delete") and the second press deletes, on the phone's entry and in the desktop's menu. Every press is answered where it is pressed (a face, a tick: `lib/haptics.ts`).
- **Only a failure pops up, and nothing shifts.** State and results are said in the display window (the phone) or the console (the desktop); a press whose action failed is said in a toast at the top (`lib/toast.ts` on the phone); nothing else pops up: no success, state or network toasts; a list that fails to load is said by the sync status, nothing else. Things of one kind look and sit alike. A coloured edge or mark must mean something.
- **Every visible change animates.** A state change that swaps abruptly is a bug.

## Commands

Run from the repository root. Node 24, npm workspaces, Turborepo.

- `npm run check` — the gate: format, lint, typecheck, unit tests, license check, OpenAPI and token drift checks, the pointer check, knip (dead files, unused exports and dependencies; exceptions in `knip.json`), the audit gate (`scripts/audit-gate.mjs`: a critical npm audit finding fails, an unreachable registry only warns), then the desktop half (`scripts/check-desktop.sh`: rustfmt, clippy, `cargo test`, the IPC types' drift). Run before every commit that ends a piece of work; CI runs it on every pull request (`.github/workflows/check.yml`).
- `npm run check:image` — builds the server image, hits `/healthz`, runs the ffmpeg pipeline test inside it. `sh scripts/check-image.sh --all` also builds amd64 and arm64.
- Git hooks (Husky): `pre-commit` refuses a commit with an unformatted staged file; `pre-push` runs `npm run check` and refuses while anything is uncommitted; a push of only tags on commits already pushed skips it. Commit with plain `git commit`. Messages follow Conventional Commits: `type(scope): summary`, short and to the point, with `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `ci`, `build`, `perf` and a scope such as `server`, `mobile`, `desktop`, `sync`, `release`; a body only when the why isn't obvious. Never pipe the check through a filter (it hides the exit code): send its output to a file instead.
- `npm run clean` — deletes what the builds leave behind (tens of gigabytes over time): the build folders with the desktop's Dev app in them, what Gradle built inside `node_modules`, Turborepo's cache and the Docker volumes of `check-desktop-linux.sh`. The finished `.apk` and `.ipa`, the signing files and the installed packages stay; the next build of everything is slow once.
- `npm run format` — Prettier. Generated files and migrations are ignored.
- `npm run openapi:generate` — after any change to a server DTO or route: rewrites `spec/api/openapi.json` and the TypeScript client. The desktop app's Rust types regenerate themselves at build time.
- `npm run notices:generate` — writes `THIRD_PARTY_NOTICES.md` (the license texts of what the apps ship; ignored by git). CI writes it for the desktop builds and the release; `npm run app:debug -w desktop` writes it before bundling. Needs the whole workspace installed and the network for `cargo metadata`.
- `npm run tokens:generate` — after editing `packages/tokens/tokens.json`: rewrites the TS theme, CSS variables and Tailwind preset.
- `npm run db:generate -w server` — a new Drizzle migration after a schema change.
- `npm run build:android -w mobile` — prebuild and a Gradle release APK (`apps/mobile/SimpleVoiceDiary.apk`). No Expo account needed. With `ANDROID_KEYSTORE` and `ANDROID_KEYSTORE_PASSWORD` (`apps/mobile/.env.local`, not committed) it is the real app, signed with its own key; without them, or with `ANDROID_KEYSTORE=` in front, "Simple Voice Diary Dev" (`dev.simplevoicediary.dev`) beside it.
- `npm run install:ios -w mobile` — an iOS Release signed by `APPLE_TEAM_ID` (`apps/mobile/.env.local`, not committed), bundle ID `dev.simplevoicediary.dev`, installed on the paired iPhone or iPad. `npm run build:ios -w mobile` — the unsigned `apps/mobile/SimpleVoiceDiary.ipa` (`dev.simplevoicediary.sideload`) for Sideloadly or AltStore. `npm run check:ios` — a simulator build. All three prebuild `ios/` from scratch. The real ID `dev.simplevoicediary` is never signed by a free team.
- iOS device logs: a Release build prints no JavaScript to `devicectl … --console`. Write a temporary log file into `Paths.document` and copy it off with `xcrun devicectl device copy from --device <udid> --domain-type appDataContainer --domain-identifier dev.simplevoicediary.dev --source Documents/<file> --destination …`; a simulator's container is on the Mac (`xcrun simctl get_app_container <udid> dev.simplevoicediary.dev data`). Scripts cannot tap the simulator.
- `python3 apps/mobile/scripts/emu.py launch|texts|tap|hold|shot …` — drives the app on the Android emulator over adb (see its header; the Dev app unless `APP_ID=dev.simplevoicediary`).
- `swift scripts/make-icon.swift` — draws the app icons (then `npm run icons -w desktop` for the desktop's); `cd apps/desktop && swift scripts/make-tray-icon.swift …` — the menu-bar mark (see its header).
- `python3 apps/mobile/scripts/make-sounds.py` — synthesized stand-ins for the transition sounds, written over the shipped ones (only if the recording ever has to go).
- Desktop app (`apps/desktop`): `npm run app -w desktop` (Dev build with hot reload); `npm run app:debug -w desktop` builds the signed Dev bundle (set `APPLE_SIGNING_IDENTITY="Apple Development"` so the microphone grant survives rebuilds); `npm run self-test -w desktop` plays its own test files on a Mac; `sh scripts/check-desktop-linux.sh` builds and tests the Rust workspace on Linux in Docker (the encoder, the playback self-test under Xvfb) and type-checks the whole workspace for Windows. Debug builds take `--page diary|trash|sync|devices|admin|settings|entry|menu|search|find|panel|dialog` and `--self-test <report.json>`, and print the web view's errors to stderr.
- Looking at the desktop app without touching real data: `node apps/desktop/scripts/dev-server.mjs <folder>` starts a server on a free port with sample entries and signs the Dev build in under `<folder>/home`; start the app with `HOME=<folder>/home …/Simple Voice Diary Dev.app/Contents/MacOS/simple-voice-diary`, photograph only its window with `swift apps/desktop/scripts/shot.swift "Simple Voice Diary Dev" out.png`.

## Things that bite

- ESLint is type-aware (`strictTypeChecked`, the phone app included): every `.ts` file a workspace lints must be in its tsconfig's `include`, tool configs too.
- New npm dependencies with install scripts must be approved (`npm approve-scripts <pkg>`); the allow-list is in the root `package.json`. `min-release-age=7` means a version published in the last week will not install.
- Installing into a workspace right after creating its `package.json` sometimes records nothing; check the file and run the install again.
- Server code is ESM with NodeNext: relative imports need the `.js` extension. Injected classes must be value imports, not `import type`.
- Server tests need `ffmpeg` and `ffprobe` on PATH (macOS: `brew install ffmpeg`). They run the real app with a controllable clock (`t.clock.advance(ms)`) and jobs run by hand (`t.app.get(JobRunner).drain()`); the harness keeps the server's own job poll off (`autoRunJobs: false`), so a test never races the runner.
- Every write is one `db.transaction(fn, { behavior: "immediate" })`; hash passwords before it, never inside.
- A gesture-handler callback is compiled as a worklet and takes a **copy** of any variable of its own file that it mentions: a module-level `let` read there is stale for ever. Keep such state in another module and call its functions (`record-controller.ts`, `strip-controller.ts`).
- Do not change what is rendered inside a `GestureDetector`'s view by adding Reanimated `entering`/`exiting` views while the app also unmounts their parent: Fabric fails with "the specified child already has a parent". Animate opacity instead.
- Anything a held finger reports many times a second (a pan's `onUpdate`) must not make new React state unless something visible changes: the record reducer returns the same object for a move that changes nothing. Counters and meters are drawn with Reanimated on the UI thread.
- A Reanimated style follows only the shared values it reads itself. A read inside a helper function the style calls is never seen to change: read `.get()` in the style worklet.
- A script cannot click an app on a Mac whose terminal is not trusted for Accessibility, and cannot answer the microphone dialog. Never photograph the whole screen: `shot.swift` takes one app's window.
- In the desktop app a bare key (Space, an arrow, Return) is never a menu's accelerator: it would be taken from a field being typed in. Such keys go through `apps/desktop/src/lib/keys.ts`, which stands aside for fields.
- Never judge audio content on the Android emulator (its microphone is off-pitch); use a phone.
- The desktop app's Rust core blocks (the engine, reqwest's blocking client, the recorder): call it from threads (`spawn_blocking`), never on an async runtime's worker. Never hold one of its locks across a call to the engine, the network or the recorder.
- WebKitGTK cannot play media from a custom URL scheme: the desktop app serves audio over loopback HTTP (`src-tauri/src/media.rs`). ADTS files have no length the engines agree on; a capture made here is never skipped through.
- tauri-build copies `bundle.resources` on every cargo build (clippy, tests, `tauri dev`) and fails when one is missing, so the notices are a resource only in `src-tauri/tauri.bundle.conf.json`, which the bundling builds pass with `--config` (`app:debug`, CI) after writing the file.
- ts-rs writes Rust's `i64` as `bigint`: mark such fields `#[ts(type = "number")]`. The generated TypeScript (`apps/desktop/src/generated`) is drift-checked by `check-desktop.sh`.
- `useStore`'s selector may build a new object each read only because the hook keeps a shallowly equal one; anything else that returns fresh objects to `useSyncExternalStore` loops for ever (React error 185).
- Only one Dev desktop app runs at a time (single instance per identifier): wait for none to run before launching one for a screenshot, and quit it after.
- iOS with expo-audio: the native recorder's constructor takes options unconverted (lift `OPTIONS.ios`), and the audio session is switched off 100 ms after any player pauses unless something plays or records, so `record()` switches it on first. Anything native-only on one platform (`DateTimePickerAndroid`, `PermissionsAndroid`, `android.maxFileSize`) needs its iOS counterpart or a platform check.
- On iOS each screen sets the status bar (react-native-screens); expo-status-bar's style is ignored there. The root layout passes `statusBarStyle` from the app's theme.
- A screen with a bar at the bottom puts the bar's colour under the home indicator: the deck takes `insets.bottom` itself; a screen with a keyboard keeps the inset outside its `KeyboardAvoidingView` as a strip in the bar's colour.
- The iOS keychain is written through `lib/secure-store.ts` (after first unlock, this device only); never call `expo-secure-store` directly.
