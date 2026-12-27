import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addMember,
  createEntry,
  createTestApp,
  id,
  mid,
  pull,
  setupAdmin,
  type EntryBody,
  type Session,
  type TestApp,
} from "./harness.js";

describe("tag operations", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
    await createEntry(t, me.token, id(1));
    await createEntry(t, me.token, id(2));
    await tag(id(1), ["walk", "Family"]);
    await tag(id(2), ["walk"]);
  });
  afterEach(() => t.close());

  const tag = (entryId: string, tagsAdd: string[]) =>
    t.call<EntryBody>("PUT", `/api/v1/entries/${entryId}`, {
      token: me.token,
      body: { mutationId: mid(), tagsAdd },
    });
  const tagsOf = async (entryId: string) => (await tag(entryId, [])).body.entry.tags;
  const post = (path: string, body: unknown, token = me.token) =>
    t.call<{ name: string; displayName: string; color: string | null; code?: string }>(
      "POST",
      `/api/v1/tags/${path}`,
      { token, body },
    );

  it("sets and clears a color, by any spelling of the name", async () => {
    expect((await post("color", { name: " WALK ", color: "sage" })).body).toEqual({
      name: "walk",
      displayName: "walk",
      color: "sage",
    });
    expect((await post("color", { name: "walk", color: null })).body.color).toBeNull();
    expect((await post("color", { name: "walk", color: "#ff0000" })).status).toBe(400);
    expect((await post("color", { name: "nope", color: "sky" })).status).toBe(404);
  });

  it("renames a tag on every entry", async () => {
    const res = await post("rename", { from: "walk", to: "Hike" });
    expect(res.body).toMatchObject({ name: "hike", displayName: "Hike" });
    expect(await tagsOf(id(1))).toEqual(["hike", "family"]);
    expect(await tagsOf(id(2))).toEqual(["hike"]);
  });

  it("keeps the place of a renamed tag, and of two merged the first one's", async () => {
    await tag(id(1), ["bus", "work"]);
    await post("rename", { from: "family", to: "zoo" });
    expect(await tagsOf(id(1))).toEqual(["walk", "zoo", "bus", "work"]);
    await post("rename", { from: "work", to: "zoo" });
    expect(await tagsOf(id(1))).toEqual(["walk", "zoo", "bus"]);
    await post("rename", { from: "walk", to: "bus" });
    expect(await tagsOf(id(1))).toEqual(["bus", "zoo"]);
  });

  it("refuses a new name with a control or direction character, as on an entry", async () => {
    for (const to of ["Hi\u202Eke", "Hi\u0007ke"]) {
      const res = await post("rename", { from: "walk", to });
      expect(res.status).toBe(400);
    }
  });

  it("changes only the display form when the new name is the same tag", async () => {
    const res = await post("rename", { from: "family", to: "FAMILY" });
    expect(res.body).toMatchObject({ name: "family", displayName: "FAMILY" });
    expect(await tagsOf(id(1))).toEqual(["walk", "family"]);
  });

  it("merges into an existing tag, whose color and name win", async () => {
    await post("color", { name: "family", color: "peach" });
    await post("color", { name: "walk", color: "sky" });
    const res = await post("rename", { from: "walk", to: "family" });
    expect(res.body).toEqual({ name: "family", displayName: "Family", color: "peach" });
    expect(await tagsOf(id(1))).toEqual(["family"]);
    expect(await tagsOf(id(2))).toEqual(["family"]);
  });

  it("deletes a tag from every entry and tells other devices", async () => {
    const before = (await pull(t, me.token, { since: 0 })).body;
    expect((await post("delete", { name: "walk" })).status).toBe(204);
    expect(await tagsOf(id(1))).toEqual(["family"]);
    const after = await pull(t, me.token, { since: before.nextSince, epoch: before.epoch });
    expect(after.body.changes.map((c) => c.kind).sort()).toEqual([
      "entry.upsert",
      "entry.upsert",
      "tag.delete",
    ]);
  });

  it("cannot see or change another user's tags", async () => {
    const other = await addMember(t, me.token, "anna");
    expect((await post("rename", { from: "walk", to: "x" }, other.token)).status).toBe(404);
    expect((await post("delete", { name: "walk" }, other.token)).status).toBe(404);
    expect(await tagsOf(id(1))).toEqual(["walk", "family"]);
  });
});
