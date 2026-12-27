import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addMember,
  createEntry,
  createTestApp,
  id,
  mid,
  NEW_ENTRY,
  pull,
  setupAdmin,
  type EntryBody,
  type Session,
  type TestApp,
} from "./harness.js";

type Err = { code: string; details?: Record<string, unknown> };

describe("entries", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
  });
  afterEach(() => t.close());

  const put = (entryId: string, body: Record<string, unknown>, token = me.token) =>
    t.call<EntryBody & Err>("PUT", `/api/v1/entries/${entryId}`, {
      token,
      body: { mutationId: mid(), ...body },
    });

  it("creates an entry with a server-derived local date and version 1", async () => {
    const res = await createEntry(t, me.token, id(1), { title: "Morning" });
    expect(res.status).toBe(200);
    expect(res.body.entry).toMatchObject({
      id: id(1),
      title: "Morning",
      note: null,
      tags: [],
      version: 1,
      deletedAt: null,
      audioStatus: "awaiting_upload",
      pinnedLocalDate: "2026-11-10",
    });
  });

  it("derives the day from the entry's own time zone", async () => {
    // 23:30 in Lisbon on the 10th is already the 11th in UTC+1 and in UTC.
    const res = await createEntry(t, me.token, id(1), {
      pinnedAt: "2026-11-10T23:30:00.000Z",
      pinnedTz: "Europe/Lisbon",
    });
    expect(res.body.entry.pinnedLocalDate).toBe("2026-11-10");
    const moved = await put(id(1), { fields: { pinnedTz: "Asia/Tokyo" } });
    expect(moved.body.entry.pinnedLocalDate).toBe("2026-11-11");
  });

  it("applies a mutation once: a retry with the same id changes nothing", async () => {
    await createEntry(t, me.token, id(1));
    const body = { mutationId: mid(), fields: { title: "First" } };
    const first = await t.call<EntryBody>("PUT", `/api/v1/entries/${id(1)}`, {
      token: me.token,
      body,
    });
    await put(id(1), { fields: { title: "Second" } });
    // The response to `body` was lost; the client retries it after a newer edit landed.
    const retry = await t.call<EntryBody>("PUT", `/api/v1/entries/${id(1)}`, {
      token: me.token,
      body,
    });
    expect(first.body.entry.version).toBe(2);
    expect(retry.body.entry).toMatchObject({ title: "Second", version: 3 });
    const log = await pull(t, me.token, { since: 0 });
    expect(log.body.nextSince).toBe(3);
  });

  it("is last write wins per field, and a no-op bumps nothing", async () => {
    await createEntry(t, me.token, id(1), { title: "T", note: "N" });
    const a = await put(id(1), { fields: { title: "A" } });
    const b = await put(id(1), { fields: { note: "B" } });
    expect(b.body.entry).toMatchObject({ title: "A", note: "B", version: 3 });
    const same = await put(id(1), { fields: { title: "A" } });
    expect(same.body.entry.version).toBe(3);
    expect(a.body.entry.version).toBe(2);
    const cleared = await put(id(1), { fields: { note: null } });
    expect(cleared.body.entry.note).toBeNull();
  });

  it("sets recordedAt once and ignores a later value", async () => {
    await createEntry(t, me.token, id(1));
    const res = await put(id(1), {
      fields: { recordedAt: "2020-01-01T00:00:00.000Z", title: "x" },
    });
    expect(res.status).toBe(200);
    expect(res.body.entry.recordedAt).toBe(NEW_ENTRY.recordedAt);
  });

  it("answers entry.deleted for an unknown id without the fields needed to create it", async () => {
    const res = await put(id(9), { fields: { title: "orphan edit" } });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("entry.deleted");
  });

  it("rejects malformed input, unknown fields and server-owned fields", async () => {
    const bad: Record<string, unknown>[] = [
      { fields: { ...NEW_ENTRY, pinnedAt: "2026-11-10 08:00" } },
      { fields: { ...NEW_ENTRY, pinnedAt: "2101-01-01T00:00:00.000Z" } },
      { fields: { ...NEW_ENTRY, pinnedTz: "Nowhere/City" } },
      { fields: { ...NEW_ENTRY, version: 7 } },
      { fields: { ...NEW_ENTRY, audioStatus: "ready" } },
      { fields: NEW_ENTRY, userId: "someone" },
      { fields: { ...NEW_ENTRY, title: "x".repeat(201) } },
      { fields: NEW_ENTRY, tagsAdd: ["   "] },
    ];
    for (const body of bad) {
      const res = await put(id(1), body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.code).toBe("request.invalid");
    }
    expect(
      (
        await t.call<Err>("PUT", "/api/v1/entries/not-a-uuid", {
          token: me.token,
          body: { mutationId: mid(), fields: NEW_ENTRY },
        })
      ).status,
    ).toBe(400);
  });

  describe("tags", () => {
    const epoch = async () => (await pull(t, me.token, { since: 0 })).body.epoch;
    it("stores normalized names, keeps the first display form, and applies deltas as set operations", async () => {
      await createEntry(t, me.token, id(1));
      const added = await put(id(1), { tagsAdd: ["  Ľubo ", "Walk"] });
      expect(added.body.entry.tags).toEqual(["ľubo", "walk"]);
      // Two devices adding different tags both win; a duplicate add is a no-op.
      const more = await put(id(1), { tagsAdd: ["family", "WALK"], tagsRemove: ["ľubo"] });
      expect(more.body.entry.tags).toEqual(["walk", "family"]);

      const log = await pull(t, me.token, { since: 0 });
      const tagItems = log.body.changes.filter((c) => c.kind.startsWith("tag."));
      expect(tagItems.map((c) => [c.kind, c.data?.name ?? c.name, c.data?.displayName])).toEqual([
        ["tag.upsert", "walk", "Walk"],
        ["tag.upsert", "family", "family"],
        ["tag.delete", "ľubo", undefined], // its last use is gone, so the row is too
      ]);
    });

    it("puts them in the order given, adding and removing none by it", async () => {
      await createEntry(t, me.token, id(1));
      const start = await put(id(1), { tagsAdd: ["a", "b", "c"] });
      const seq = (await pull(t, me.token, { since: 0 })).body.nextSince;
      const ordered = await put(id(1), { tagsOrder: ["C", "gone", "a", "c"] });
      expect(ordered.body.entry.tags).toEqual(["c", "a", "b"]);
      expect(ordered.body.entry.version).toBe(start.body.entry.version + 1);
      const log = await pull(t, me.token, { since: seq, epoch: await epoch() });
      expect(log.body.changes.map((c) => [c.kind, c.data?.tags])).toEqual([
        ["entry.upsert", ["c", "a", "b"]],
      ]);
      // The order it has already changes nothing.
      const same = await put(id(1), { tagsOrder: ["c", "a", "b"] });
      expect(same.body.entry.version).toBe(ordered.body.entry.version);
      // With adds and removes: after them.
      const all = await put(id(1), {
        tagsAdd: ["d", "e"],
        tagsRemove: ["a"],
        tagsOrder: ["e", "b", "a"],
      });
      expect(all.body.entry.tags).toEqual(["e", "b", "c", "d"]);
    });

    it("takes an order of more tags than an entry may have", async () => {
      await createEntry(t, me.token, id(1));
      const names = Array.from({ length: 31 }, (_, i) => `tag ${i}`);
      await put(id(1), { tagsAdd: names.slice(0, 30) });
      const res = await put(id(1), { tagsOrder: names.toReversed() });
      expect(res.status).toBe(200);
      expect(res.body.entry.tags[0]).toBe("tag 29");
    });

    it("ignores a name no tag can have, as any it does not know", async () => {
      await createEntry(t, me.token, id(1));
      await put(id(1), { tagsAdd: ["a", "b"] });
      const res = await put(id(1), { tagsOrder: ["\u202Ex", "b", "a"] });
      expect(res.status).toBe(200);
      expect(res.body.entry.tags).toEqual(["b", "a"]);
    });

    it("refuses more than the allowed number of tags and changes nothing", async () => {
      await createEntry(t, me.token, id(1));
      await put(id(1), { tagsAdd: Array.from({ length: 30 }, (_, i) => `tag ${i}`) });
      const res = await put(id(1), {
        tagsAdd: ["one too many"],
        fields: { title: "should not apply" },
      });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe("entry.too_many_tags");
      const after = await put(id(1), { fields: { note: "n" } });
      expect(after.body.entry.title).toBeNull();
      expect(after.body.entry.tags).toHaveLength(30);
    });
  });

  describe("trash", () => {
    const del = (entryId: string, mutationId = mid(), token = me.token) =>
      t.call<EntryBody & Err>("DELETE", `/api/v1/entries/${entryId}`, {
        token,
        query: { mutationId },
      });
    const restore = (entryId: string, mutationId = mid(), token = me.token) =>
      t.call<EntryBody & Err>("POST", `/api/v1/entries/${entryId}/restore`, {
        token,
        body: { mutationId },
      });

    it("deletes, refuses edits while in the trash, and restores", async () => {
      await createEntry(t, me.token, id(1), { title: "T" });
      const deleted = await del(id(1));
      expect(deleted.body.entry.deletedAt).toBe("2026-11-11T10:00:00.000Z");
      expect(deleted.body.entry.version).toBe(2);

      const edit = await put(id(1), { fields: { note: "late" } });
      expect(edit.status).toBe(409);
      expect(edit.body.code).toBe("entry.deleted");

      t.clock.advance(60_000);
      const again = await del(id(1));
      expect(again.body.entry).toMatchObject({ deletedAt: "2026-11-11T10:00:00.000Z", version: 2 });

      const restored = await restore(id(1));
      expect(restored.body.entry).toMatchObject({ deletedAt: null, version: 3, title: "T" });
      expect((await restore(id(1))).body.entry.version).toBe(3);
    });

    it("does not re-trash when a delete is retried after another device restored the entry", async () => {
      await createEntry(t, me.token, id(1));
      const deleteMutation = mid();
      await del(id(1), deleteMutation); // response lost
      await restore(id(1)); // another device
      const retry = await del(id(1), deleteMutation);
      expect(retry.status).toBe(200);
      expect(retry.body.entry.deletedAt).toBeNull();
    });

    it("requires a mutation id and answers 404 for an unknown entry", async () => {
      await createEntry(t, me.token, id(1));
      expect((await t.call("DELETE", `/api/v1/entries/${id(1)}`, { token: me.token })).status).toBe(
        400,
      );
      expect((await del(id(2))).status).toBe(404);
      expect((await restore(id(2))).status).toBe(404);
    });
  });

  it("never lets one user read, change or take over another user's entry", async () => {
    const other = await addMember(t, me.token, "anna");
    await createEntry(t, me.token, id(1), { title: "mine" });

    const steal = await put(id(1), { fields: { ...NEW_ENTRY, title: "hers now" } }, other.token);
    expect(steal.status).toBe(404);
    expect(
      (
        await t.call("DELETE", `/api/v1/entries/${id(1)}`, {
          token: other.token,
          query: { mutationId: mid() },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await t.call("POST", `/api/v1/entries/${id(1)}/restore`, {
          token: other.token,
          body: { mutationId: mid() },
        })
      ).status,
    ).toBe(404);

    const mine = await put(id(1), { fields: { note: "still mine" } });
    expect(mine.body.entry).toMatchObject({ title: "mine", version: 2 });
    expect((await pull(t, other.token, { since: 0 })).body.changes).toEqual([]);
  });
});
