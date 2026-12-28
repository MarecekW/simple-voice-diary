---
name: changing-sync
description: Changing how clients sync — the outbox, push, pull, audio upload, conflicts, resync, sign-out or tag normalization. The two engines (TypeScript in packages/core for the phone, Rust in apps/desktop's diary-sync for the desktop app) must behave alike, so a change starts as a vector in spec/sync/vectors/ and then lands in both. Use for any change to packages/core/src/sync, apps/desktop/src-tauri/crates/diary-sync, spec/sync/vectors/ or a sync endpoint's behaviour.
---

# Changing sync

Two engines, one behaviour: TypeScript for the phone and Rust for the desktop app. The vectors are the contract between them: an engine is right when it passes every vector, and a behaviour no vector pins down is one the engines may already disagree on.

Read first: `docs/sync.md` (the protocol, the engines' rules, the vector format and the matching rules).

## Where things are

|                     | TypeScript (phone)                                  | Rust (desktop app)                                                   |
| ------------------- | --------------------------------------------------- | -------------------------------------------------------------------- |
| Engine              | `packages/core/src/sync/sync-engine.ts`, `store.ts` | `apps/desktop/src-tauri/crates/diary-sync/src/engine.rs`, `store.rs` |
| Vector model        | `packages/core/src/sync/vector.ts`                  | `crates/diary-sync/src/vector_runner.rs` (top)                       |
| Runner              | `packages/core/src/sync/vector-runner.ts`           | `crates/diary-sync/src/vector_runner.rs`                             |
| Runs every vector   | `packages/core/src/sync/vectors.spec.ts`            | `vector_runner.rs` (`the_engine_conforms_to_every_vector`)           |
| Wiring into the app | `apps/mobile/src/lib/engine/`                       | the app crate, `apps/desktop/src-tauri/src/`                         |

Shared: `spec/sync/vectors/*.json` (one file per case, named after its `name`), `spec/sync/vectors.schema.json` (the format), `spec/sync/vectors.index.json` (the list every runner requires), `spec/rules/tag-names.json` (tag normalization cases the server and every client pass), and the rule cases every client's tests read: `spec/rules/backoff.json`, `spec/rules/recovery.json`, `spec/rules/cache-plan.json`, `spec/rules/file-names.json`, `spec/rules/server-address.json`.

## Steps

1. **The vector first.** Change the vector that covers the behaviour, or add one: `spec/sync/vectors/<name>.json` with `name`, `description` (the rule, in one sentence), `clock`, `mutationIds`, `initial` and `steps`. A network step scripts the server's replies and lists the exact requests expected. Add a new name to `spec/sync/vectors.index.json`.
2. If the format itself must grow (a new action, a new field to check): the schema, every vector model and runner, with the same meaning, and say it in `docs/sync.md`.
3. **Run it and see it fail** in the TypeScript engine: `npm run test:unit -w @repo/core -- sync`.
4. Change the TypeScript engine until it passes.
5. Change the Rust engine until it passes: `cd apps/desktop/src-tauri && cargo test -p diary-sync`.
6. If the server's side changes, `apps/server/src/sync/` and its e2e test (`apps/server/test/sync.e2e.spec.ts`); a new or changed endpoint follows `adding-an-endpoint`.
7. Keep `docs/sync.md` true. If older apps would now misbehave against a newer server, or the reverse, the release raises a minimum (`cutting-releases`).
8. `npm run check` runs both engines' tests.

## What must hold

- Nothing the server has not confirmed is ever dropped: unsent changes and local audio survive a `401`, a resync, a refused item and a sign-in as someone else.
- A sent outbox item is frozen and retried with the same `mutationId`; a later edit is a new item.
- `apply` never touches the network; network operations resolve on a failed request and reject only for a bug.
- One change in a vector's meaning changes every runner in the same commit.
