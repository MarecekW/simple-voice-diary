// What the server logs: one line per API request, domain events with a stable
// `event` name, and nothing a diary says. This file's first app decides the process's
// logger (nestjs-pino keeps one per process), at the lowest level, into this stream.
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB, type Db } from "../src/db/database.js";
import { JobRunner } from "../src/jobs/job-runner.js";
import { SERVER_VERSION } from "../src/version.js";
import { adts, sha256 } from "./audio-fixtures.js";
import {
  ADMIN,
  createEntry,
  createTestApp,
  id,
  mid,
  setupAdmin,
  type Session,
  type TestApp,
} from "./harness.js";

type Line = Record<string, unknown> & { event?: string; msg?: string };
const lines: Line[] = [];
const raw: string[] = [];
const stream = new Writable({
  write(chunk: Buffer, _encoding, done) {
    for (const text of chunk.toString("utf8").split("\n")) {
      if (text.trim() === "") continue;
      raw.push(text);
      lines.push(JSON.parse(text) as Line);
    }
    done();
  },
});

const junk = new TextEncoder().encode("not audio ".repeat(100));
const events = (name: string): Line[] => lines.filter((l) => l.event === name);
const requestLine = (reqId: string): Line | undefined =>
  lines.find((l) => (l.req as { id?: string } | undefined)?.id === reqId && "res" in l);

describe("logging", () => {
  let t: TestApp;
  let me: Session;
  beforeAll(async () => {
    t = await createTestApp({ logLevel: "verbose" }, { logStream: stream });
    me = await setupAdmin(t, "SECRET-DEVICE");
  });
  afterAll(() => t.close());

  it("writes one JSON line per API request, with its id, caller, address and error code", async () => {
    const res = await t.call("DELETE", `/api/v1/entries/${id(9)}`, {
      token: me.token,
      query: { mutationId: mid() },
      headers: { "X-Request-Id": "trace-1234" },
    });
    expect(res.headers.get("x-request-id")).toBe("trace-1234");
    const line = requestLine("trace-1234");
    expect(line).toMatchObject({
      level: "info",
      version: SERVER_VERSION,
      msg: `DELETE /api/v1/entries/${id(9)} 404`,
      // Without its query string.
      req: { method: "DELETE", url: `/api/v1/entries/${id(9)}`, ip: "127.0.0.1" },
      route: "/api/v1/entries/:id",
      res: { statusCode: 404 },
      userId: me.me.user.id,
      deviceId: me.me.device.id,
      errorCode: "not_found",
    });
    expect(typeof line?.responseTime).toBe("number");

    // An id that does not look like one is replaced, not echoed.
    const odd = await t.call("GET", "/api/v1/setup/status", {
      headers: { "X-Request-Id": "bad id\twith spaces" },
    });
    expect(odd.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps the health check out, and a device's polling at debug", async () => {
    const before = lines.length;
    await t.call("GET", "/healthz");
    expect(lines.slice(before).filter((l) => "res" in l)).toEqual([]);

    const sync = await t.call("GET", "/api/v1/sync/changes", {
      token: me.token,
      query: { since: 0 },
      headers: { "X-Request-Id": "poll-1" },
    });
    expect(sync.status).toBe(200);
    expect(requestLine("poll-1")?.level).toBe("debug");
  });

  it("names what happened: sign-ins, an upload, a delete, a failed job", async () => {
    await t.call("POST", "/api/v1/auth/login", {
      body: { username: "CANARY-USER", password: "wrong", deviceName: "x", platform: "macos" },
      contract: false,
    });
    expect(events("auth.login_failed").at(-1)).toMatchObject({
      level: "warn",
      reason: "unknown_user",
      context: "Auth",
    });
    await t.call("POST", "/api/v1/auth/login", {
      body: { username: ADMIN.username, password: "wrong", deviceName: "x", platform: "macos" },
      contract: false,
    });
    expect(events("auth.login_failed").at(-1)).toMatchObject({
      reason: "wrong_password",
      userId: me.me.user.id,
    });
    // Events inside a request carry its id and address.
    expect((events("auth.login_failed").at(-1)?.req as { ip?: string }).ip).toBe("127.0.0.1");

    await t.call("POST", "/api/v1/auth/login", {
      body: {
        username: ADMIN.username,
        password: ADMIN.password,
        deviceName: "SECRET-DEVICE-2",
        platform: "macos",
      },
    });
    expect(events("auth.login").at(-1)).toMatchObject({
      userId: me.me.user.id,
      platform: "macos",
    });

    await createEntry(t, me.token, id(1), { title: "SECRET-TITLE", note: "SECRET-NOTE" });
    expect(events("entries.created").at(-1)).toMatchObject({ entryId: id(1) });
    await t.call("PUT", `/api/v1/entries/${id(1)}`, {
      token: me.token,
      body: { mutationId: mid(), fields: { title: "SECRET-TITLE-2" }, tagsAdd: ["SECRET-TAG"] },
    });
    expect(events("entries.updated").at(-1)).toMatchObject({
      fields: ["title"],
      tagsAdded: 1,
    });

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
    expect(events("audio.upload_accepted").at(-1)).toMatchObject({
      entryId: id(1),
      bytes: bytes.length,
    });
    await t.app.get(JobRunner).drain();
    expect(events("media.converted").at(-1)).toMatchObject({ entryId: id(1), path: "copy" });

    await t.call("DELETE", `/api/v1/entries/${id(1)}`, {
      token: me.token,
      query: { mutationId: mid() },
    });
    expect(events("entries.deleted").at(-1)).toMatchObject({ entryId: id(1) });

    await createEntry(t, me.token, id(2));
    await t.call("PUT", `/api/v1/entries/${id(2)}/audio`, {
      token: me.token,
      raw: junk,
      headers: {
        "Content-Type": "audio/aac",
        "X-Content-SHA256": sha256(junk),
        "X-Duration-Ms": "1000",
      },
    });
    await t.app.get(JobRunner).drain();
    expect(events("job.failed").at(-1)).toMatchObject({
      level: "error",
      type: "media",
      entryId: id(2),
      err: { type: "PermanentJobError" },
    });
  });

  it("says an upload the client gave up on was aborted, with its caller", async () => {
    await createEntry(t, me.token, id(7));
    const abort = new AbortController();
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) return new Promise(() => undefined); // then nothing more, until aborted
        sent = true;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    const upload = fetch(`${t.base}/api/v1/entries/${id(7)}/audio`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${me.token}`,
        "X-Client-Version": SERVER_VERSION,
        "Content-Type": "audio/aac",
        "Content-Length": String(1024 * 1024),
        "X-Content-SHA256": "0".repeat(64),
        "X-Duration-Ms": "1000",
        "X-Request-Id": "aborted-1",
      },
      body,
      duplex: "half",
      signal: abort.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    abort.abort();
    await upload.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(requestLine("aborted-1")).toMatchObject({
      level: "info",
      msg: `PUT /api/v1/entries/${id(7)}/audio aborted`,
      aborted: true,
      userId: me.me.user.id,
    });
  });

  it("warns about an entry from a device whose clock is more than a day ahead", async () => {
    // The test clock stands at 2026-11-11T10:00Z.
    await createEntry(t, me.token, id(3), { recordedAt: "2026-11-13T10:00:00.000Z" });
    expect(events("entries.clock_ahead").at(-1)).toMatchObject({ level: "warn", entryId: id(3) });
    // Recorded offline yesterday and sent today is normal.
    const before = events("entries.clock_ahead").length;
    await createEntry(t, me.token, id(4), { recordedAt: "2026-11-10T08:00:00.000Z" });
    expect(events("entries.clock_ahead")).toHaveLength(before);
  });

  it("never logs what the diary says, a name, a password, a token or an audio hash", async () => {
    await t.call("PATCH", "/api/v1/me/settings", {
      token: me.token,
      body: { displayName: "SECRET-DISPLAY" },
    });
    await t.call("POST", "/api/v1/auth/change-password", {
      token: me.token,
      body: { currentPassword: ADMIN.password, newPassword: "SECRET-PASSWORD-NEW" },
    });
    // A body that is not JSON: the parser's error quotes it. Refused in the API's shape,
    // and logged like any request.
    await fetch(`${t.base}/api/v1/entries/${id(5)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${me.token}`,
        "Content-Type": "application/json",
        "X-Client-Version": SERVER_VERSION,
      },
      body: '{"fields": {"title": "SECRET-JSON',
    }).then(async (res) => {
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("request.invalid");
      expect(res.headers.get("x-request-id")).not.toBeNull();
    });
    const zip = await fetch(`${t.base}/api/v1/export`, {
      headers: { Authorization: `Bearer ${me.token}`, "X-Client-Version": SERVER_VERSION },
    });
    await zip.arrayBuffer();

    const text = raw.join("\n");
    for (const secret of [
      "SECRET",
      "CANARY",
      me.token,
      ADMIN.password,
      sha256(adts(1)),
      sha256(junk),
      "mutationId=",
      "authorization",
    ])
      expect(text, secret).not.toContain(secret);
    expect(events("export.finished")).toHaveLength(1);
  });

  it("logs a failed database write without the statement's values", async () => {
    // A trigger makes the insert fail inside SQLite, on a note with a line shaped like a
    // stack frame.
    t.app
      .get<Db & { $client: { exec(sql: string): void } }>(DB)
      .$client.exec(
        "create trigger refuse before insert on entries begin select raise(abort, 'refused'); end",
      );
    const res = await t.call("PUT", `/api/v1/entries/${id(6)}`, {
      token: me.token,
      contract: false,
      body: {
        mutationId: mid(),
        fields: {
          note: "First line\n    at SECRET-FRAME (file:///app/x.js:1:2)",
          pinnedAt: "2026-11-11T09:00:00.000Z",
          pinnedTz: "Europe/Bratislava",
          recordedAt: "2026-11-11T09:00:00.000Z",
          recordedTz: "Europe/Bratislava",
        },
      },
    });
    expect(res.status).toBe(500);
    // Through the repository the driver's own error arrives unwrapped; Drizzle's form that
    // lists the values is covered in logger.config.spec.ts.
    expect(events("request.failed").at(-1)?.err).toMatchObject({ type: "SqliteError" });
    expect(raw.join("\n")).not.toContain("SECRET");
  });
});
