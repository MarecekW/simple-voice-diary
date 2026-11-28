import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DB, writeMeta } from "../src/db/database.js";
import {
  addMember,
  createEntry,
  createTestApp,
  id,
  mid,
  pull,
  setupAdmin,
  type Session,
  type TestApp,
} from "./harness.js";

type Err = { code: string; details?: { epoch?: string } };

describe("sync pull", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
  });
  afterEach(() => t.close());

  const edit = (entryId: string, fields: Record<string, unknown>) =>
    t.call("PUT", `/api/v1/entries/${entryId}`, {
      token: me.token,
      body: { mutationId: mid(), fields },
    });

  it("starts from 0 without an epoch and returns current snapshots, one item per entity", async () => {
    await createEntry(t, me.token, id(1), { title: "one" });
    await createEntry(t, me.token, id(2), { title: "two" });
    await edit(id(1), { title: "one, edited" });

    const first = await pull(t, me.token, { since: 0 });
    expect(first.status).toBe(200);
    expect(first.body.epoch.length).toBeGreaterThan(10);
    // Entry 1 changed at seq 1 and 3: it appears once, at 3, after entry 2.
    expect(first.body.changes.map((c) => [c.kind, c.seq, c.data?.title])).toEqual([
      ["entry.upsert", 2, "two"],
      ["entry.upsert", 3, "one, edited"],
    ]);
    expect(first.body).toMatchObject({ nextSince: 3, hasMore: false });

    const idle = await pull(t, me.token, { since: 3, epoch: first.body.epoch });
    expect(idle.body).toMatchObject({ changes: [], nextSince: 3, hasMore: false });
  });

  it("pages with limit and hasMore; nextSince is the highest seq scanned", async () => {
    for (let n = 1; n <= 5; n++) await createEntry(t, me.token, id(n));
    const a = await pull(t, me.token, { since: 0, limit: 2 });
    expect(a.body.changes.map((c) => c.seq)).toEqual([1, 2]);
    expect(a.body).toMatchObject({ nextSince: 2, hasMore: true });
    const b = await pull(t, me.token, { since: 2, epoch: a.body.epoch, limit: 2 });
    const c = await pull(t, me.token, { since: b.body.nextSince, epoch: a.body.epoch, limit: 2 });
    expect(b.body.hasMore).toBe(true);
    expect(c.body.changes.map((x) => x.seq)).toEqual([5]);
    expect(c.body.hasMore).toBe(false);
  });

  it("tells the client to resync when the epoch differs or the cursor cannot be trusted", async () => {
    await createEntry(t, me.token, id(1));
    const { epoch } = (await pull(t, me.token, { since: 0 })).body;

    const beyond = await t.call<Err>("GET", "/api/v1/sync/changes", {
      token: me.token,
      query: { since: 999, epoch },
    });
    expect(beyond.status).toBe(409);
    expect(beyond.body).toMatchObject({ code: "sync.resync", details: { epoch } });

    const noEpoch = await t.call<Err>("GET", "/api/v1/sync/changes", {
      token: me.token,
      query: { since: 1 },
    });
    expect(noEpoch.body.code).toBe("sync.resync");

    writeMeta(t.app.get(DB), "sync_epoch", "after-restore");
    const stale = await t.call<Err>("GET", "/api/v1/sync/changes", {
      token: me.token,
      query: { since: 1, epoch },
    });
    expect(stale.body).toMatchObject({ code: "sync.resync", details: { epoch: "after-restore" } });
    // From zero with the new epoch works.
    expect((await pull(t, me.token, { since: 0, epoch: "after-restore" })).status).toBe(200);
  });

  it("includes settings changes and never another user's changes", async () => {
    const other = await addMember(t, me.token, "anna");
    await createEntry(t, other.token, id(50), { title: "hers" });
    await t.call("PATCH", "/api/v1/me/settings", {
      token: me.token,
      body: { theme: "dark", displayName: "M" },
    });

    const mine = await pull(t, me.token, { since: 0 });
    expect(mine.body.changes).toHaveLength(1);
    expect(mine.body.changes[0]).toMatchObject({
      kind: "settings.upsert",
      data: { displayName: "M", settings: { theme: "dark" } },
    });
    // The cursor moves past rows it skipped: other users' changes are not re-scanned forever.
    const hers = await pull(t, other.token, { since: 0 });
    expect(hers.body.changes.map((c) => c.kind)).toEqual(["entry.upsert"]);
  });

  it("validates the query", async () => {
    for (const query of [
      { since: -1 },
      { since: 0, limit: 0 },
      { since: 0, limit: 501 },
      { since: 0, extra: 1 },
      {},
    ]) {
      expect(
        (
          await t.call("GET", "/api/v1/sync/changes", {
            token: me.token,
            query: query as Record<string, number>,
          })
        ).status,
      ).toBe(400);
    }
  });
});
