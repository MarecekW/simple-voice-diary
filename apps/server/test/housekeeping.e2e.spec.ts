import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DB, type Db } from "../src/db/database.js";
import { jobs } from "../src/db/schema.js";
import { Housekeeping } from "../src/housekeeping/housekeeping.js";
import { JobRunner } from "../src/jobs/job-runner.js";
import { JobsRepo } from "../src/jobs/jobs.repo.js";
import { adts, sha256 } from "./audio-fixtures.js";
import {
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

const DAY = 24 * 60 * 60 * 1000;
type Err = { code: string };

describe("trash, purge and housekeeping", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
  });
  afterEach(() => t.close());

  const runJobs = () => t.app.get(JobRunner).drain();
  const del = (entryId: string, mutationId = mid()) =>
    t.call<EntryBody & Err>("DELETE", `/api/v1/entries/${entryId}`, {
      token: me.token,
      query: { mutationId },
    });
  const restore = (entryId: string) =>
    t.call<EntryBody & Err>("POST", `/api/v1/entries/${entryId}/restore`, {
      token: me.token,
      body: { mutationId: mid() },
    });
  const put = (entryId: string, body: Record<string, unknown>) =>
    t.call<EntryBody & Err>("PUT", `/api/v1/entries/${entryId}`, {
      token: me.token,
      body: { mutationId: mid(), ...body },
    });

  async function entryWithAudio(entryId: string): Promise<void> {
    await createEntry(t, me.token, entryId, { title: "T" });
    await put(entryId, { tagsAdd: ["walk"] });
    const bytes = adts(2);
    await t.call("PUT", `/api/v1/entries/${entryId}/audio`, {
      token: me.token,
      raw: bytes,
      headers: {
        "Content-Type": "audio/aac",
        "X-Content-SHA256": sha256(bytes),
        "X-Duration-Ms": "2000",
      },
    });
    await runJobs();
  }

  it("keeps a trashed entry for the retention period, then purges it for good", async () => {
    await entryWithAudio(id(1));
    const audioDir = join(t.dataDir, "audio", me.me.user.id, id(1));
    await del(id(1));
    const cursor = (await pull(t, me.token, { since: 0 })).body;

    t.clock.advance(29 * DAY);
    await runJobs();
    expect(existsSync(join(audioDir, "audio.m4a"))).toBe(true);
    expect((await restore(id(1))).status).toBe(200);
    await del(id(1)); // the retention period starts again from this delete

    t.clock.advance(29 * DAY);
    await runJobs();
    expect(existsSync(audioDir)).toBe(true);

    t.clock.advance(2 * DAY);
    await runJobs();
    expect(existsSync(audioDir)).toBe(false);

    // Other devices learn of the purge as a delete, and of the tag that lost its last use.
    const after = await pull(t, me.token, { since: cursor.nextSince, epoch: cursor.epoch });
    expect(after.body.changes.map((c) => [c.kind, c.id ?? c.name])).toEqual([
      ["tag.delete", "walk"],
      ["entry.delete", id(1)],
    ]);
  });

  it("never lets a purged id come back", async () => {
    await createEntry(t, me.token, id(1));
    const staleMutation = mid();
    await put(id(1), {
      mutationId: staleMutation,
      fields: { title: "edit whose response was lost" },
    });
    await del(id(1));
    t.clock.advance(31 * DAY);
    await runJobs();

    for (const res of [
      await put(id(1), { fields: { title: "old device's pending edit" } }),
      await put(id(1), { fields: { ...NEW_ENTRY, title: "resync re-push with full fields" } }),
      await put(id(1), {
        mutationId: staleMutation,
        fields: { title: "retry of an applied mutation" },
      }),
      await restore(id(1)),
      await del(id(1)),
      await t.call<Err>("PUT", `/api/v1/entries/${id(1)}/audio`, {
        token: me.token,
        raw: new Uint8Array(10),
        headers: {
          "Content-Type": "audio/aac",
          "X-Content-SHA256": sha256(new Uint8Array(10)),
          "X-Duration-Ms": "1",
        },
      }),
    ]) {
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("entry.deleted");
    }
    // A first pull by a new device reports the purged entry as a delete, never as data.
    const fresh = await pull(t, me.token, { since: 0 });
    expect(fresh.body.changes.filter((c) => c.kind === "entry.upsert")).toEqual([]);
  });

  it("does not purge an entry restored after its purge was queued", async () => {
    await createEntry(t, me.token, id(1), { title: "keep me" });
    await del(id(1));
    t.clock.advance(31 * DAY);
    t.app.get(Housekeeping).scan(); // the purge job is now queued
    await restore(id(1));
    await runJobs();
    expect((await put(id(1), { fields: { note: "still here" } })).body.entry).toMatchObject({
      title: "keep me",
      deletedAt: null,
    });
  });

  it("purges an entry whose conversion never ran, without leaving its job behind", async () => {
    await createEntry(t, me.token, id(1));
    const bytes = adts(1);
    await t.call("PUT", `/api/v1/entries/${id(1)}/audio`, {
      token: me.token,
      raw: bytes,
      headers: {
        "Content-Type": "audio/aac",
        "X-Content-SHA256": sha256(bytes),
        "X-Duration-Ms": "1000",
      },
    });
    await del(id(1));
    t.clock.advance(31 * DAY);
    // The purge is queued after the media job, so the conversion runs first, then the purge.
    await runJobs();
    expect(existsSync(join(t.dataDir, "audio", me.me.user.id, id(1)))).toBe(false);
    expect(t.app.get(JobsRepo).stats()).toMatchObject({ queued: 0, running: 0, failed: 0 });
  });

  it("writes one database snapshot a day and keeps the newest 14", async () => {
    const dir = join(t.dataDir, "backups");
    for (let day = 0; day < 16; day++) {
      await runJobs();
      await runJobs(); // a second run the same day adds nothing
      t.clock.advance(DAY);
    }
    const files = readdirSync(dir)
      .filter((f) => f.startsWith("diary-"))
      .sort();
    expect(files).toHaveLength(14);
    expect(files[0]).toBe("diary-2026-11-13.sqlite");
    expect(files.at(-1)).toBe("diary-2026-11-26.sqlite");
    expect(readdirSync(dir).some((f) => f.endsWith(".tmp"))).toBe(false);
  });

  it("forgets applied mutations after 90 days", async () => {
    await createEntry(t, me.token, id(1), { title: "first" });
    const old = mid();
    await put(id(1), { mutationId: old, fields: { title: "second" } });
    await put(id(1), { fields: { title: "third" } });
    t.clock.advance(91 * DAY);
    await runJobs();
    // The record is gone, so the same id is treated as a new mutation and applies.
    expect(
      (await put(id(1), { mutationId: old, fields: { title: "second" } })).body.entry.title,
    ).toBe("second");
  });

  it("forgets finished jobs after a week and keeps failed ones", async () => {
    const db = t.app.get<Db>(DB);
    const repo = t.app.get(JobsRepo);
    const now = t.clock.iso();
    for (const [i, status] of (["done", "failed"] as const).entries()) {
      repo.enqueue(db, { type: "media", entryId: id(i + 1), userId: me.me.user.id, now });
      const job = repo.claim(now);
      if (job === undefined) throw new Error("no job to claim");
      if (status === "done") repo.finish(job.id, now);
      else repo.fail(job.id, "unreadable", now);
    }
    const statuses = () => db.select({ status: jobs.status }).from(jobs).all();

    t.clock.advance(6 * DAY);
    t.app.get(Housekeeping).scan();
    expect(statuses()).toHaveLength(2);
    t.clock.advance(2 * DAY);
    t.app.get(Housekeeping).scan();
    expect(statuses()).toEqual([{ status: "failed" }]);
  });

  it("removes abandoned upload temp files older than a day", async () => {
    const dir = join(t.dataDir, "uploads");
    mkdirSync(dir, { recursive: true });
    const { utimesSync } = await import("node:fs");
    writeFileSync(join(dir, "old.part"), "x");
    writeFileSync(join(dir, "fresh.part"), "x");
    const twoDaysAgo = new Date(Date.now() - 2 * DAY);
    utimesSync(join(dir, "old.part"), twoDaysAgo, twoDaysAgo);
    // A background image's decode cut off by a crash.
    const user = join(t.dataDir, "users", "someone");
    mkdirSync(user, { recursive: true });
    writeFileSync(join(user, "background-lg.jpg"), "x");
    writeFileSync(join(user, "background-lg.jpg.1234.tmp"), "x");
    utimesSync(join(user, "background-lg.jpg"), twoDaysAgo, twoDaysAgo);
    utimesSync(join(user, "background-lg.jpg.1234.tmp"), twoDaysAgo, twoDaysAgo);
    t.app.get(Housekeeping).scan();
    expect(readdirSync(dir)).toEqual(["fresh.part"]);
    expect(readdirSync(user)).toEqual(["background-lg.jpg"]);
  });
});
