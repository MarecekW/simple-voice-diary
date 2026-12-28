---
name: adding-an-endpoint
description: Adding or changing a server endpoint in apps/server (NestJS, zod, Drizzle) and carrying it to every client — schemas, @Authed/@Public/@AdminOnly, operationId, @ApiErrors, scoping, the one-transaction rule, logging, the scoping e2e case, npm run openapi:generate, the contract-shapes fixture, and the phone and desktop callers. Use when adding a route, changing a DTO or a response, or adding an error code.
---

# Adding an endpoint

Look at a neighbour first: `apps/server/src/entries/tags.controller.ts` is a small, complete example. If the endpoint changes entries, tags or audio that clients keep offline, it is part of sync: read `changing-sync` too.

## Server

1. **Schemas in zod.** Bodies are `z.strictObject(...)` with `.meta({ id: "SomethingDto" })`, so the contract names them. Integers are `z.int()` (a bare number becomes a floating-point type in a generated client). Limits come from `common/limits.ts`. Reuse what `entries.schemas.ts` and the neighbours already define.
2. **Who may call it.** `@Authed()` (`auth/auth.decorators.ts`, documents 400, 401, 403, 426), `@Public()` or `@AdminOnly()` (`auth/auth.context.ts`), on the class or the method. A device signed in with `readOnly` is refused unless the method is marked `@AllowReadOnly()`: open a route to it only if it changes nothing.
3. **The contract.** `@ApiOperation({ operationId: "verbNoun" })`, `@ApiOkResponse({ standardSchema: ... })`, and `@ApiErrors(...)` for every other status the method can answer. The e2e harness fails a test that gets an undocumented status. Errors are `throw new ApiError(status, "area.code", "English for logs")` (`common/api-error.ts`); clients switch on `code`, never on `message`.
4. **Scoping.** Every query takes the user's id, in the repository, never ad hoc. Something that belongs to another user is `404 not_found`, never `403`.
5. **Writes.** One `this.db.transaction(fn, { behavior: "immediate" })` per request. Hash a password before it, never inside.
6. **Logging.** After the commit: `this.logger.log({ event: "area.what_happened", entryId, ... }, "Short sentence")`. Ids, counts, sizes, durations and codes only; never titles, notes, tag names, names, usernames, tokens, hashes or bodies. An error is logged as `err`.
7. **Register** a new controller in `apps/server/src/app.module.ts`.

## Tests

- An e2e test in `apps/server/test/<area>.e2e.spec.ts` with the harness (`createTestApp`, `setupAdmin`, `addMember`, `t.call`). Time moves with `t.clock.advance(ms)`; jobs run with `t.app.get(JobRunner).drain()`.
- **A case in `apps/server/test/scoping.e2e.spec.ts`**: its `MATRIX` must name every `operationId` in the contract, and the case proves user B cannot reach user A's data (`expect404`).
- `apps/server/test/read-only.e2e.spec.ts` tries every operation with a read-only sign-in: a route opened to it, or a public one, goes in the lists at its top.
- Run one file: `npm run test:unit -w server -- scoping` (needs `ffmpeg` and `ffprobe` on PATH).

## The contract and the clients

1. `npm run openapi:generate` rewrites `spec/api/openapi.json` and `packages/api-client/src/generated/schema.ts`. Commit both; `npm run check` fails on drift. `apps/server/test/openapi-rules.spec.ts` checks the contract rules (`docs/architecture.md`, "The API") on the result.
2. The desktop app's Rust types (`apps/desktop/src-tauri/crates/diary-api/build.rs`) regenerate themselves at build time from the same file.
3. Only for a **new kind of shape** a client generator might get wrong: add it to `apps/server/test/contract-shapes/shapes.ts`, run `UPDATE_FIXTURES=1 npm run test:unit -w server` to rewrite `spec/api/contract-shapes.json`, then `npm run openapi:generate` again, and add the client-side checks (`packages/api-client/test/contract-shapes/contract-shapes.spec.ts`, `apps/desktop/src-tauri/crates/diary-api/src/contract_tests.rs`).
4. Every client, in the same change: the phone calls through `apps/mobile/src/lib/api.ts`, the desktop app either from its Rust core (`diary_api::ApiClient` with a generated type from `diary_api::types`) or, for a server list it only shows, from the UI through `serverApi` (`apps/desktop/src/lib/server.ts`), the generated client from `@repo/api-client` whose requests the core sends. Never hand-write a type the generated client has.
5. An error code a user can meet gets a sentence in the phone's catalog (`apps/mobile/src/lib/i18n/locales/en.json`), which the desktop app reads too; desktop wording of its own goes in `apps/desktop/src/i18n/desktop.json`.
6. `docs/architecture.md` lists the error codes and `docs/sync.md` the sync endpoints' rules: keep them true.
7. If older apps or servers would get the new behaviour wrong, the release raises a minimum (`cutting-releases`).

Then `npm run check`.
