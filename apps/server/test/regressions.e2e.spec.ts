// Regression tests: each pins down a behaviour that is easy to break.
import Database from "better-sqlite3";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthService } from "../src/auth/auth.service.js";
import { DB, openDatabase, type Db } from "../src/db/database.js";
import { audioFileNames } from "../src/export/file-names.js";
import { JobRunner, type JobHandler } from "../src/jobs/job-runner.js";
import { JobsRepo } from "../src/jobs/jobs.repo.js";
import { UsersRepo } from "../src/users/users.repo.js";
import { SERVER_VERSION } from "../src/version.js";
import {
  ADMIN,
  createEntry,
  createTestApp,
  id,
  login,
  mid,
  NEW_ENTRY,
  setupAdmin,
  type EntryBody,
  type Session,
  type TestApp,
} from "./harness.js";

type Err = { code: string };

describe("review regressions", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
  });
  afterEach(() => t.close());

  const put = (entryId: string, body: Record<string, unknown>) =>
    t.call<EntryBody & Err>("PUT", `/api/v1/entries/${entryId}`, {
      token: me.token,
      body: { mutationId: mid(), ...body },
    });

  it("tells clients never to answer from a cache, and accepts the strong tag colours", async () => {
    // From a cache, a repeated GET /users would show a user as enabled after they were
    // disabled.
    const users = await t.call("GET", "/api/v1/users", { token: me.token });
    expect(users.headers.get("cache-control")).toBe("private, no-store");
    const health = await t.call("GET", "/healthz");
    expect(health.headers.get("cache-control")).toBe("private, no-store");

    await put(id(1), { fields: NEW_ENTRY, tagsAdd: ["recap"] });
    const colour = await t.call("POST", "/api/v1/tags/color", {
      token: me.token,
      body: { name: "recap", color: "forest" },
    });
    expect(colour.status).toBeLessThan(300);
  });

  it("treats an id in upper case as the same entry", async () => {
    const lower = "0190a1b2-0000-7000-8000-0000000000ab";
    await put(lower, { fields: { ...NEW_ENTRY, title: "one" } });
    const edited = await put(lower.toUpperCase(), {
      fields: { title: "edited through the upper-case id" },
    });
    expect(edited.status).toBe(200);
    expect(edited.body.entry).toMatchObject({
      id: lower,
      title: "edited through the upper-case id",
      version: 2,
    });

    // The same holds for mutation ids: an upper-case retry is still a retry.
    const mutation = "0190a1b2-0000-7000-8000-00000000beef";
    await put(lower, { mutationId: mutation, fields: { note: "n" } });
    const retry = await put(lower, {
      mutationId: mutation.toUpperCase(),
      fields: { note: "different" },
    });
    expect(retry.body.entry).toMatchObject({ note: "n", version: 3 });
  });

  it("refuses a mutation id reused for another entry or another operation", async () => {
    await createEntry(t, me.token, id(1));
    const mutation = mid();
    await put(id(1), { mutationId: mutation, fields: { title: "t" } });

    const otherEntry = await put(id(2), {
      mutationId: mutation,
      fields: { ...NEW_ENTRY, title: "a new entry" },
    });
    expect(otherEntry.status).toBe(422);
    expect(otherEntry.body.code).toBe("mutation.reused");

    const otherOperation = await t.call<Err>("DELETE", `/api/v1/entries/${id(1)}`, {
      token: me.token,
      query: { mutationId: mutation },
    });
    expect(otherOperation.status).toBe(422);
    // Nothing was lost or applied by the refused requests.
    expect((await put(id(1), {})).body.entry).toMatchObject({ title: "t", deletedAt: null });
  });

  it("rejects timestamps that are not real, and stores time zones in their canonical spelling", async () => {
    for (const pinnedAt of [
      "2026-02-30T23:30:00.000Z",
      "2026-11-10T24:00:00.000Z",
      "2026-13-01T00:00:00.000Z",
    ]) {
      const res = await put(id(1), { fields: { ...NEW_ENTRY, pinnedAt } });
      expect(res.status, pinnedAt).toBe(400);
    }
    const created = await t.call<{ entry: { pinnedTz: string } }>(
      "PUT",
      `/api/v1/entries/${id(1)}`,
      {
        token: me.token,
        body: { mutationId: mid(), fields: { ...NEW_ENTRY, pinnedTz: "europe/prague" } },
      },
    );
    expect(created.body.entry.pinnedTz).toBe("Europe/Prague");
    // An alias is stored as the zone it stands for.
    const alias = await put(id(2), { fields: { ...NEW_ENTRY, pinnedTz: "US/Eastern" } });
    expect((alias.body.entry as unknown as { pinnedTz: string }).pinnedTz).toBe("America/New_York");
    expect((await put(id(3), { fields: { ...NEW_ENTRY, pinnedTz: "Not/AZone" } })).status).toBe(
      400,
    );
  });

  it("rejects control characters and direction overrides in titles and tags, but allows line breaks in notes", async () => {
    await createEntry(t, me.token, id(1));
    expect((await put(id(1), { fields: { title: "evil\u0000title" } })).status).toBe(400);
    expect((await put(id(1), { fields: { title: "txt.\u202Eexe" } })).status).toBe(400);
    expect((await put(id(1), { tagsAdd: ["bad\u0007tag"] })).status).toBe(400);
    expect((await put(id(1), { fields: { note: "line one\nline two\ttabbed" } })).status).toBe(200);
    expect((await put(id(1), { fields: { note: "bell\u0007" } })).status).toBe(400);
  });

  it("signs every other device out when the password changes, and keeps this one", async () => {
    const mac = await login(t, ADMIN.username, ADMIN.password, "Mac");
    await t.call("POST", "/api/v1/auth/change-password", {
      token: mac.token,
      body: { currentPassword: ADMIN.password, newPassword: "a brand new password" },
    });
    expect((await t.call("GET", "/api/v1/auth/me", { token: mac.token })).status).toBe(200);
    expect((await t.call("GET", "/api/v1/auth/me", { token: me.token })).status).toBe(401);
  });

  it("limits one address trying many usernames, not only one username", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 62; i++) {
      const res = await t.call("POST", "/api/v1/auth/login", {
        body: { username: `user-${i}`, password: "x", deviceName: "x", platform: "macos" },
      });
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 401)).toHaveLength(60);
    expect(statuses.slice(60)).toEqual([429, 429]);
  });

  it("counts a whole IPv6 /64 as one client", async () => {
    await t.close();
    t = await createTestApp({ trustProxy: 1 });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await t.call("POST", "/api/v1/auth/login", {
        body: { username: "marek", password: "x", deviceName: "x", platform: "macos" },
        headers: { "X-Forwarded-For": `2001:db8:1:2::${i + 1}` },
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("signs nobody in with a password that was changed while it was being checked", async () => {
    const users = t.app.get(UsersRepo);
    const user = users.byUsername(ADMIN.username);
    if (user === undefined) throw new Error("no admin");
    const auth = t.app.get(AuthService);
    const info = { deviceName: "x", platform: "macos" } as const;
    const signingIn = auth.login(
      { username: ADMIN.username, password: ADMIN.password, ...info },
      SERVER_VERSION,
    );
    users.update(t.app.get<Db>(DB), user.id, { passwordHash: "changed" });
    await expect(signingIn).rejects.toMatchObject({
      response: { code: "auth.invalid_credentials" },
    });
  });

  it("lets only the first of two password changes at once through", async () => {
    const users = t.app.get(UsersRepo);
    const user = users.byUsername(ADMIN.username);
    if (user === undefined) throw new Error("no admin");
    const changing = t.app
      .get(AuthService)
      .changePassword(
        { userId: user.id, deviceId: me.me.device.id, role: "admin", readOnly: false },
        ADMIN.password,
        "the slower of the two",
      );
    users.update(t.app.get<Db>(DB), user.id, { passwordHash: "changed" });
    await expect(changing).rejects.toMatchObject({ response: { code: "auth.wrong_password" } });
    expect(users.byUsername(ADMIN.username)?.passwordHash).toBe("changed");
  });

  it("gives every exported file a name of its own, even when a title looks like a suffix", () => {
    const entry = (entryId: string, title: string) => ({
      id: entryId,
      title,
      pinnedAt: "2026-05-05T08:00:00.000Z",
      pinnedTz: "UTC",
    });
    const names = [
      ...audioFileNames([
        entry("a", "A"),
        entry("b", "A"),
        entry("c", "A_2"),
        entry("d", "A"),
      ]).values(),
    ];
    expect(new Set(names).size).toBe(4);
    expect(names).toEqual([
      "audio/2026-05-05_08-00_A.m4a",
      "audio/2026-05-05_08-00_A_2.m4a",
      "audio/2026-05-05_08-00_A_2_2.m4a",
      "audio/2026-05-05_08-00_A_3.m4a",
    ]);
  });

  it("leaves a job alone when the server is shutting down, so the next boot retries it", async () => {
    await createEntry(t, me.token, id(1));
    const jobs = t.app.get(JobsRepo);
    const runner = t.app.get(JobRunner);
    jobs.enqueue(t.app.get(DB), {
      type: "purge",
      entryId: id(1),
      userId: me.me.user.id,
      now: t.clock.iso(),
    });
    // A handler that is interrupted the way a killed ffmpeg interrupts the media job.
    const interrupted: JobHandler = {
      run: async () => {
        await runner.onApplicationShutdown();
        throw new Error("child process was killed");
      },
      onFailed: () => {
        throw new Error("a job interrupted by shutdown must not be marked failed");
      },
    };
    runner.register("purge", interrupted);
    await runner.drain();
    expect(jobs.stats()).toMatchObject({ running: 1, failed: 0 });
    expect(jobs.resetRunning(t.clock.iso())).toBe(1); // what the next boot does
    expect(jobs.stats()).toMatchObject({ queued: 1, running: 0 });
  });
});

describe("a data directory written by a newer version", () => {
  it("is refused at boot instead of being opened against an unknown schema", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "svd-newer-"));
    try {
      openDatabase(dataDir).close();
      const raw = new Database(join(dataDir, "db", "diary.sqlite"));
      raw
        .prepare(
          "insert into __drizzle_migrations (hash, created_at) values ('from-the-future', 9999999999999)",
        )
        .run();
      raw.close();
      expect(() => openDatabase(dataDir)).toThrow(/newer version/);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe("the migration that gives tags an order", () => {
  it("numbers the tags of every entry by name, as they were shown until then", () => {
    const file = (name: string) =>
      readFileSync(new URL(`../drizzle/${name}.sql`, import.meta.url), "utf8");
    const db = new Database(":memory:");
    for (const step of ["0000_initial", "0001_v1_tables", "0002_mutation_target"])
      db.exec(file(step));
    db.pragma("foreign_keys = OFF");
    db.exec(
      `insert into entry_tags (entry_id, user_id, name_norm)
       values ('e1', 'u', 'walk'), ('e1', 'u', 'family'), ('e2', 'u', 'walk')`,
    );
    db.exec(file("0003_tag_order"));
    expect(
      db.prepare("select entry_id, name_norm, position from entry_tags order by 1, 3").raw().all(),
    ).toEqual([
      ["e1", "family", 0],
      ["e1", "walk", 1],
      ["e2", "walk", 0],
    ]);
  });
});
