// User A's data is invisible and untouchable to user B. Every operation in
// the contract must appear in the matrix below, so a new endpoint cannot be added without
// deciding how it is scoped and proving it.
import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JobRunner } from "../src/jobs/job-runner.js";
import { buildOpenApiDocument } from "../src/openapi.js";
import { SERVER_VERSION } from "../src/version.js";
import { adts, image, sha256 } from "./audio-fixtures.js";
import {
  ADMIN,
  addMember,
  createEntry,
  createTestApp,
  id,
  mid,
  NEW_ENTRY,
  pull,
  setupAdmin,
  type Session,
  type TestApp,
} from "./harness.js";

let t: TestApp;
let a: Session; // the admin, who owns the data
let b: Session; // a member, who must not reach it
const ENTRY = id(1);

beforeAll(async () => {
  t = await createTestApp();
  a = await setupAdmin(t);
  b = await addMember(t, a.token, "bea");
  await createEntry(t, a.token, ENTRY, { title: "A's entry", note: "private" });
  await t.call("PUT", `/api/v1/entries/${ENTRY}`, {
    token: a.token,
    body: { mutationId: mid(), tagsAdd: ["secret-tag"] },
  });
  const bytes = adts(1);
  await t.call("PUT", `/api/v1/entries/${ENTRY}/audio`, {
    token: a.token,
    raw: bytes,
    headers: {
      "Content-Type": "audio/aac",
      "X-Content-SHA256": sha256(bytes),
      "X-Duration-Ms": "1000",
    },
  });
  await t.app.get(JobRunner).drain();
  await t.call("PUT", "/api/v1/me/background", {
    token: a.token,
    raw: image("jpg", 64, 64),
    headers: { "Content-Type": "image/jpeg" },
  });
});
afterAll(() => t.close());

const asB = (method: string, path: string, options: Record<string, unknown> = {}) =>
  t.call<Record<string, unknown>>(method, path, { token: b.token, ...options });
const expect404 = async (method: string, path: string, options: Record<string, unknown> = {}) =>
  expect((await asB(method, path, options)).status, `${method} ${path}`).toBe(404);
const expect403 = async (method: string, path: string, options: Record<string, unknown> = {}) =>
  expect((await asB(method, path, options)).status, `${method} ${path}`).toBe(403);
const stillIntact = async () => {
  const entry = (
    await t.call<{ entry: Record<string, unknown> }>("PUT", `/api/v1/entries/${ENTRY}`, {
      token: a.token,
      body: { mutationId: mid() },
    })
  ).body.entry;
  expect(entry).toMatchObject({
    title: "A's entry",
    note: "private",
    tags: ["secret-tag"],
    deletedAt: null,
    audioStatus: "ready",
  });
};

/** How each operation is scoped, and the proof. */
const MATRIX: Record<string, () => Promise<void>> = {
  // No user data at all.
  getHealth: async () => expect((await t.call("GET", "/healthz")).status).toBe(200),
  getSetupStatus: async () =>
    expect((await t.call("GET", "/api/v1/setup/status")).body).toEqual({ needsSetup: false }),
  register: async () =>
    expect(
      (
        await t.call("POST", "/api/v1/setup/register", {
          body: {
            username: "eve",
            displayName: "E",
            password: "a long password",
            deviceName: "x",
            platform: "ios",
          },
        })
      ).status,
    ).toBe(409),
  login: async () =>
    expect(
      (
        await t.call("POST", "/api/v1/auth/login", {
          body: {
            username: ADMIN.username,
            password: "bea's own password",
            deviceName: "x",
            platform: "ios",
          },
        })
      ).status,
    ).toBe(401),

  // Act on the caller only: there is no id to point at someone else.
  getMe: async () =>
    expect(((await asB("GET", "/api/v1/auth/me")).body.user as { username: string }).username).toBe(
      "bea",
    ),
  updateSettings: async () => {
    await asB("PATCH", "/api/v1/me/settings", { body: { displayName: "Bea B." } });
    const mine = await t.call<{ user: { displayName: string } }>("GET", "/api/v1/auth/me", {
      token: a.token,
    });
    expect(mine.body.user.displayName).toBe(ADMIN.displayName);
  },
  changePassword: async () =>
    expect(
      (
        await asB("POST", "/api/v1/auth/change-password", {
          body: { currentPassword: "correct horse battery", newPassword: "trying A's password" },
        })
      ).status,
    ).toBe(403),
  logout: async () => {
    const extra = await addMember(t, a.token, "temp");
    expect((await t.call("POST", "/api/v1/auth/logout", { token: extra.token })).status).toBe(204);
    expect((await t.call("GET", "/api/v1/auth/me", { token: a.token })).status).toBe(200);
  },
  setBackground: async () => {
    await asB("PUT", "/api/v1/me/background", {
      raw: image("png", 32, 32),
      headers: { "Content-Type": "image/png" },
    });
    const mine = await fetch(`${t.base}/api/v1/me/background?size=lg`, {
      headers: { Authorization: `Bearer ${a.token}`, "X-Client-Version": SERVER_VERSION },
    });
    expect(mine.status).toBe(200); // A's image is still A's own 64×64 one
    expect((await mine.arrayBuffer()).byteLength).toBeGreaterThan(0);
  },
  deleteBackground: async () => {
    await asB("DELETE", "/api/v1/me/background");
    const mine = await fetch(`${t.base}/api/v1/me/background?size=sm`, {
      headers: { Authorization: `Bearer ${a.token}`, "X-Client-Version": SERVER_VERSION },
    });
    expect(mine.status).toBe(200);
  },
  getBackground: async () => expect404("GET", "/api/v1/me/background", { query: { size: "lg" } }),

  // Admin only.
  listUsers: () => expect403("GET", "/api/v1/users"),
  createUser: () =>
    expect403("POST", "/api/v1/users", { body: { username: "mallory", displayName: "M" } }),
  updateUser: () =>
    expect403("PATCH", `/api/v1/users/${a.me.user.id}`, { body: { disabled: true } }),
  getAdminStatus: () => expect403("GET", "/api/v1/admin/status"),

  // Lists return only the caller's rows.
  listDevices: async () => {
    const list = (await asB("GET", "/api/v1/devices")).body.devices as { id: string }[];
    expect(list.map((d) => d.id)).not.toContain(a.me.device.id);
  },
  pullChanges: async () => {
    const page = await pull(t, b.token, { since: 0 });
    expect(JSON.stringify(page.body.changes)).not.toContain("A's entry");
    expect(
      page.body.changes.filter((c) => c.kind.startsWith("entry.") || c.kind.startsWith("tag.")),
    ).toEqual([]);
  },
  exportDiary: async () => {
    const res = await fetch(`${t.base}/api/v1/export`, {
      headers: { Authorization: `Bearer ${b.token}`, "X-Client-Version": SERVER_VERSION },
    });
    expect(res.status).toBe(200);
    const zip = Buffer.from(await res.arrayBuffer());
    expect(zip.includes("A's entry")).toBe(false);
    expect(zip.includes("secret-tag")).toBe(false);
  },

  // Addressed by id or name: someone else's looks exactly like a missing one.
  renameDevice: () =>
    expect404("PATCH", `/api/v1/devices/${a.me.device.id}`, { body: { name: "pwned" } }),
  revokeDevice: () => expect404("DELETE", `/api/v1/devices/${a.me.device.id}`),
  putEntry: async () => {
    await expect404("PUT", `/api/v1/entries/${ENTRY}`, {
      body: { mutationId: mid(), fields: { title: "pwned" } },
    });
    await expect404("PUT", `/api/v1/entries/${ENTRY}`, {
      body: { mutationId: mid(), fields: { ...NEW_ENTRY, title: "pwned" } },
    });
  },
  deleteEntry: () =>
    expect404("DELETE", `/api/v1/entries/${ENTRY}`, { query: { mutationId: mid() } }),
  restoreEntry: () =>
    expect404("POST", `/api/v1/entries/${ENTRY}/restore`, { body: { mutationId: mid() } }),
  uploadEntryAudio: () =>
    expect404("PUT", `/api/v1/entries/${ENTRY}/audio`, {
      raw: new Uint8Array(4),
      headers: {
        "Content-Type": "audio/aac",
        "X-Content-SHA256": sha256(new Uint8Array(4)),
        "X-Duration-Ms": "1",
      },
    }),
  downloadEntryAudio: () => expect404("GET", `/api/v1/entries/${ENTRY}/audio`),
  setTagColor: () =>
    expect404("POST", "/api/v1/tags/color", { body: { name: "secret-tag", color: "sky" } }),
  renameTag: () =>
    expect404("POST", "/api/v1/tags/rename", { body: { from: "secret-tag", to: "pwned" } }),
  deleteTag: () => expect404("POST", "/api/v1/tags/delete", { body: { name: "secret-tag" } }),
};

describe("per-user scoping", () => {
  it("has a case for every operation in the contract, and no stale ones", () => {
    const doc = buildOpenApiDocument(t.app) as unknown as {
      paths: Record<string, Record<string, { operationId: string }>>;
    };
    const operations = Object.values(doc.paths).flatMap((methods) =>
      Object.values(methods).map((op) => op.operationId),
    );
    expect(Object.keys(MATRIX).sort()).toEqual([...operations].sort());
  });

  it.each(Object.keys(MATRIX))("%s", async (operationId) => {
    await MATRIX[operationId]?.();
    await stillIntact();
  });

  it("answers a request with another user's token for nothing but their own data", async () => {
    // A forged path cannot switch users either: there is no user id in any path except /users/:id (admin only).
    const doc = buildOpenApiDocument(t.app) as unknown as { paths: Record<string, unknown> };
    const withUserId = Object.keys(doc.paths).filter(
      (p) => /user/i.test(p) && p !== "/api/v1/users" && p !== "/api/v1/users/{id}",
    );
    expect(withUserId).toEqual([]);
  });
});

describe("an upload that is cut off", () => {
  it("leaves no entry state and no file behind", async () => {
    const entryId = id(2);
    await createEntry(t, a.token, entryId);
    const bytes = adts(2);
    // Announce the full length, send half, then drop the connection.
    await new Promise<void>((resolve) => {
      const req = request(`${t.base}/api/v1/entries/${entryId}/audio`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${a.token}`,
          "X-Client-Version": SERVER_VERSION,
          "Content-Type": "audio/aac",
          "Content-Length": bytes.length,
          "X-Content-SHA256": sha256(bytes),
          "X-Duration-Ms": "2000",
        },
      });
      req.on("error", () => resolve());
      req.write(bytes.slice(0, Math.floor(bytes.length / 2)), () => {
        req.destroy();
        setTimeout(resolve, 150);
      });
    });
    const entry = (
      await t.call<{ entry: Record<string, unknown> }>("PUT", `/api/v1/entries/${entryId}`, {
        token: a.token,
        body: { mutationId: mid() },
      })
    ).body.entry;
    expect(entry).toMatchObject({ audioStatus: "awaiting_upload", version: 1 });
    const { readdirSync, existsSync } = await import("node:fs");
    const path = await import("node:path");
    const dir = path.join(t.dataDir, "uploads");
    const leftovers = (): string[] => (existsSync(dir) ? readdirSync(dir) : []);
    // The server notices the dropped connection a moment later.
    for (let i = 0; i < 40 && leftovers().length > 0; i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(leftovers()).toEqual([]);
    // The same upload sent again in full is accepted.
    const again = await t.call("PUT", `/api/v1/entries/${entryId}/audio`, {
      token: a.token,
      raw: bytes,
      headers: {
        "Content-Type": "audio/aac",
        "X-Content-SHA256": sha256(bytes),
        "X-Duration-Ms": "2000",
      },
    });
    expect(again.status).toBe(200);
  });
});
