# Review instructions

What a code review of this repository looks for. The author has already run `npm run check`; the review is the second pair of eyes, and what it lets through stays. The project is kept for years and carries no tech debt: judge a change on that horizon. `CLAUDE.md` holds the rules; this file says how to check them.

## What to look for

1. **Bugs.** Anything wrong today: a state not handled, a race, an error swallowed, a branch that cannot be reached or one that should be.
2. **Data loss.** The worst thing this app can do is lose a recording. Trace every path that deletes, overwrites or gives up on audio or unsent changes: a failed upload, a revoked token, a resync, a sign-in as someone else, a crash mid-recording, a full disk. Local data that the server has not confirmed must survive all of them.
3. **Privacy and security.** One user never reaches another's data, and the answer is `404`, never `403`. Every query is scoped by `user_id` in the repository layer, never ad hoc. Input is validated by zod at the edge. No secret, token or hash leaves the server or lands in a log.
4. **The rules that are easy to break** (below). They are the reason this file exists.
5. **Reuse.** A new field, helper, component, hook or endpoint that duplicates one that exists, including one the same change adds elsewhere. Cite the existing one (`path:line`).
6. **Scope.** A feature, option or state whose cost (code, branches, tests, UI) is out of proportion to its use. Name what would go with it. Whether users need it is the maintainer's call, so this is Consider unless the cost is a defect.
7. **Comments and names.** A comment that restates the code, narrates, tells what the code used to do, or explains away a defect (see `CLAUDE.md`, "Comments"). A pointer to a document (`docs/`, `CLAUDE.md`, a plan) in code. A name vaguer than its neighbours'.
8. **Completeness.** What the change leaves untrue: a doc in `docs/`, `CLAUDE.md`, a skill, the README. A new endpoint without its scoping case; a sync change without a vector; a user-facing string outside the catalogs.

## The rules that are easy to break

- **Stored audio is never modified.** Volume and speed are the player's. Once the server has stored a recording, nothing changes the file.
- **The app writes nothing into the user's fields.** No generated or suggested titles, notes or tags. A recording cut short is saved as it stands, with nothing said about it.
- **One user never sees another's data.** `404`, not `403`, for something that belongs to someone else.
- **Every write is one transaction**, `db.transaction(fn, { behavior: "immediate" })`. Passwords are hashed before it, never inside. A log line about a change is written after the commit.
- **Logs never carry diary content.** No titles, notes, tag names, display or device names, typed usernames, passwords, tokens or their hashes, headers, bodies, query strings or audio hashes. Errors are logged as `err`, never as `String(error)` or `error.message`. Events are `{ event: "area.what", …ids and counts }`.
- **Contracts are generated.** No hand-written API type in a client; `spec/api/openapi.json` and the TypeScript client changed together with the DTO (`adding-an-endpoint`).
- **Two sync engines, one behaviour.** A change to sync starts in `spec/sync/vectors/` and lands in both engines in the same change (`changing-sync`).
- **No hard-coded UI strings.** The phone goes through `apps/mobile/src/lib/i18n/locales/en.json`; the desktop app reads the same catalog, with its own wording in `apps/desktop/src/i18n/desktop.json`.
- **Only a failure pops up, and nothing shifts.** State and results are said in the display window (the phone) or the console (the desktop app); a press whose action failed is said in a toast at the top, and nothing else pops up (no success, state or network toasts; a list that fails to load is said by the sync status, nothing else). Things of one kind look and sit alike; a coloured edge or mark means something. Every press is answered where it is pressed.
- **The desktop app is a desktop app.** A feature moved from the phone keeps its behaviour and gets a desktop layout. A bare key (Space, an arrow, Return) is never a menu's accelerator; it goes through `apps/desktop/src/lib/keys.ts`, which stands aside for fields.
- **Worklets copy.** A gesture-handler callback takes a copy of any module-level variable of its own file; state it reads lives in another module (`record-controller.ts`, `strip-controller.ts`). A Reanimated style reads `.get()` itself, not through a helper. A pan's `onUpdate` makes no new React state unless something visible changes.

## Severity

- **Must fix:** a bug, data loss, a security or privacy hole, stored audio changed, diary content in a log, one sync engine behaving differently from the other.
- **Should fix:** tech debt: duplication, a missed existing pattern, an unhandled state, a broken rule from the list above or from `CLAUDE.md`, a useless or misleading comment, something left stale.
- **Consider:** an alternative with a real trade-off, where either choice is defensible.

## Verification

A behaviour claim cites `path:line` and is traced through the code, not inferred from a name. Mark each finding **CONFIRMED** (the path is traced) or **PLAUSIBLE** (grounded in the code, not fully traced). Drop a finding the code refutes.

## Do not report

- Formatting, lint, type errors, failing tests, version drift or generated-file drift: `npm run check` catches them, and the `pre-push` hook runs it.
- Generated files beyond whether they were regenerated: `spec/api/openapi.json`, `packages/api-client/src/generated/`, the token outputs, `apps/desktop/src/generated/`, Drizzle migrations, lockfiles.
- A preference no written rule or established pattern backs.
- Decisions `CLAUDE.md` names as the maintainer's, and items a plan already carries forward.
- On a change you reviewed before: the same findings again. Say which are fixed and which are open.

## Standards by area

When a change touches an area, read its standard and judge the change against it.

| The change touches                                           | Standard                                                                                |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| a server route, DTO or zod schema                            | `adding-an-endpoint`; `docs/architecture.md` "Server", "The API"                        |
| a repository query, scoping, auth                            | `docs/product.md` "Users"; `apps/server/test/scoping.e2e.spec.ts`                       |
| a log line or an error path on the server                    | `docs/self-hosting.md` "Logs"; `apps/server/test/logging.e2e.spec.ts`                   |
| `packages/core/src/sync`, `diary-sync`, `spec/sync/vectors/` | `changing-sync`; `docs/sync.md`                                                         |
| audio conversion, storage, loudness                          | `docs/architecture.md` "Audio"                                                          |
| recording or playback on the phone                           | `docs/architecture.md` "The phone app"; `CLAUDE.md` "Recording interaction"             |
| recording or playback on the desktop                         | `docs/architecture.md` "The desktop app"                                                |
| a phone screen, key or list                                  | `docs/design.md`; `apps/mobile/src/components/ui/`                                      |
| a desktop view, menu or key                                  | `docs/design.md` "The desktop window"; `CLAUDE.md` "The desktop app is a desktop app"   |
| a user-facing string                                         | `docs/design.md` "Language"                                                             |
| `packages/tokens/tokens.json`                                | `npm run tokens:generate`; both platforms read the generated outputs                    |
| a new dependency                                             | `docs/architecture.md` "Engineering rules" (one-line justification, permissive license) |
| a version bump, `MIN_CLIENT_VERSION`, `MIN_SERVER_VERSION`   | `cutting-releases`; `docs/sync.md` "Versions"                                           |
| `.github/workflows/`, `apps/server/Dockerfile`               | `cutting-releases`; `docs/architecture.md` "Signing and distribution"                   |
