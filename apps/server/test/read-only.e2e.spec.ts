// A device signed in with `readOnly` reaches three routes and no other. The contract lists every
// route, so one added later is tried here too without a word.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JobRunner } from "../src/jobs/job-runner.js";
import { buildOpenApiDocument } from "../src/openapi.js";
import { SERVER_VERSION } from "../src/version.js";
import { adts, sha256 } from "./audio-fixtures.js";
import {
  ADMIN,
  addMember,
  createEntry,
  createTestApp,
  id,
  pull,
  setupAdmin,
  type ApiResult,
  type Session,
  type TestApp,
} from "./harness.js";

const ALLOWED = ["downloadEntryAudio", "logout", "pullChanges"];
const NEEDS_NO_SIGN_IN = ["getHealth", "getSetupStatus", "login", "register"];

let t: TestApp;
let admin: Session;
let member: Session;
const ADMINS = id(1);
const MEMBERS = id(2);

const signIn = (username: string, password: string, extra: Record<string, unknown> = {}) =>
  t.call<Session>("POST", "/api/v1/auth/login", {
    body: { username, password, deviceName: "Obsidian on Mac", platform: "macos", ...extra },
  });
const readOnly = async (who: "admin" | "member"): Promise<string> => {
  const [username, password] =
    who === "admin" ? [ADMIN.username, ADMIN.password] : ["bea", "bea's own password"];
  const res = await signIn(username, password, { readOnly: true });
  expect(res.status).toBe(200);
  return res.body.token;
};
const code = (res: ApiResult) => (res.body as { code?: string }).code;

beforeAll(async () => {
  t = await createTestApp();
  admin = await setupAdmin(t);
  member = await addMember(t, admin.token, "bea");
  const bytes = adts(1);
  for (const [token, entry] of [
    [admin.token, ADMINS],
    [member.token, MEMBERS],
  ] as const) {
    await createEntry(t, token, entry, { title: `Entry ${entry}` });
    await t.call("PUT", `/api/v1/entries/${entry}/audio`, {
      token,
      raw: bytes,
      headers: {
        "Content-Type": "audio/aac",
        "X-Content-SHA256": sha256(bytes),
        "X-Duration-Ms": "1000",
      },
    });
  }
  await t.app.get(JobRunner).drain();
});
afterAll(() => t.close());

const operations = () => {
  const doc = buildOpenApiDocument(t.app) as unknown as {
    paths: Record<string, Record<string, { operationId: string }>>;
  };
  return Object.entries(doc.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, { operationId }]) => ({
      operationId,
      method: method.toUpperCase(),
      path,
    })),
  );
};
/** Everything a request could have changed, as the full sign-ins see it. */
const everything = async () => {
  const seen: unknown[] = [];
  for (const { token } of [admin, member]) {
    seen.push((await pull(t, token, { since: 0 })).body);
    seen.push((await t.call("GET", "/api/v1/auth/me", { token })).body);
    seen.push((await t.call("GET", "/api/v1/devices", { token })).body);
  }
  seen.push((await t.call("GET", "/api/v1/users", { token: admin.token })).body);
  return seen;
};

describe("a read-only sign-in", () => {
  it.each(["admin", "member"] as const)(
    "is refused everything but its three routes, as %s",
    async (who) => {
      const token = await readOnly(who);
      const before = await everything();
      const refused: string[] = [];
      for (const { operationId, method, path } of operations()) {
        if (ALLOWED.includes(operationId) || NEEDS_NO_SIGN_IN.includes(operationId)) continue;
        const own = path.replace("{id}", who === "admin" ? ADMINS : MEMBERS);
        const res = await t.call(method, own, { token });
        expect([res.status, code(res)], operationId).toEqual([403, "auth.read_only"]);
        refused.push(operationId);
      }
      expect([...refused, ...ALLOWED, ...NEEDS_NO_SIGN_IN].sort()).toEqual(
        operations()
          .map((o) => o.operationId)
          .sort(),
      );
      expect(await everything()).toEqual(before);
    },
  );

  it.each([
    ["admin", ADMINS, MEMBERS],
    ["member", MEMBERS, ADMINS],
  ] as const)("pulls and plays the diary of its user only, as %s", async (who, own, other) => {
    const token = await readOnly(who);
    const page = await pull(t, token, { since: 0 });
    expect(page.status).toBe(200);
    const ids = page.body.changes.filter((c) => c.kind === "entry.upsert").map((c) => c.data?.id);
    expect(ids).toEqual([own]);

    const part = await fetch(`${t.base}/api/v1/entries/${own}/audio`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Client-Version": SERVER_VERSION,
        Range: "bytes=0-99",
      },
    });
    expect(part.status).toBe(206);
    expect((await part.arrayBuffer()).byteLength).toBe(100);
    expect((await t.call("GET", `/api/v1/entries/${other}/audio`, { token })).status).toBe(404);
  });

  it("signs out, and only itself", async () => {
    const token = await readOnly("member");
    expect((await t.call("POST", "/api/v1/auth/logout", { token })).status).toBe(204);
    expect((await pull(t, token, { since: 0 })).status).toBe(401);
    expect((await pull(t, member.token, { since: 0 })).status).toBe(200);
  });

  it("is listed with the other devices, and a full sign-in can sign it out", async () => {
    const res = await signIn("bea", "bea's own password", { readOnly: true });
    const device = res.body.me.device.id;
    const list = await t.call<{ devices: { id: string }[] }>("GET", "/api/v1/devices", {
      token: member.token,
    });
    expect(list.body.devices.map((d) => d.id)).toContain(device);
    await t.call("DELETE", `/api/v1/devices/${device}`, { token: member.token });
    expect((await pull(t, res.body.token, { since: 0 })).status).toBe(401);
  });

  it("waits for a temporary password to be changed, which it cannot do itself", async () => {
    const created = await t.call<{ temporaryPassword: string }>("POST", "/api/v1/users", {
      token: admin.token,
      body: { username: "new", displayName: "New" },
    });
    const { token } = (await signIn("new", created.body.temporaryPassword, { readOnly: true }))
      .body;
    expect(code(await pull(t, token, { since: 0 }))).toBe("auth.password_change_required");
    const change = await t.call("POST", "/api/v1/auth/change-password", {
      token,
      body: {
        currentPassword: created.body.temporaryPassword,
        newPassword: "a password of my own",
      },
    });
    expect(code(change)).toBe("auth.read_only");
    expect((await t.call("POST", "/api/v1/auth/logout", { token })).status).toBe(204);
  });
});

describe("a sign-in that does not ask to be read-only", () => {
  it.each([{}, { readOnly: false }])("can write: %o", async (extra) => {
    const { token } = (await signIn("bea", "bea's own password", extra)).body;
    const res = await t.call("PATCH", "/api/v1/me/settings", {
      token,
      body: { displayName: "Bea" },
    });
    expect(res.status).toBe(200);
  });
});

it("tells a read-only device to keep no recording, and any other that it may", async () => {
  const cacheOf = async (token: string) =>
    (
      await t.call("GET", `/api/v1/entries/${ADMINS}/audio`, { token, contract: false })
    ).headers.get("cache-control");
  expect(await cacheOf(await readOnly("admin"))).toBe("private, no-store");
  expect(await cacheOf(admin.token)).toContain("immutable");
});
