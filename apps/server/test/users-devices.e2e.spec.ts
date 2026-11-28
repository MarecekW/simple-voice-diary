import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DB, type Db } from "../src/db/database.js";
import { devices } from "../src/db/schema.js";
import { ADMIN, createTestApp, login, setupAdmin, type Session, type TestApp } from "./harness.js";

type Err = { code: string };
type UserResult = {
  user: { id: string; username: string; role: string; disabled: boolean; deviceCount: number };
  temporaryPassword?: string;
};

describe("users (admin)", () => {
  let t: TestApp;
  let admin: Session;
  beforeEach(async () => {
    t = await createTestApp();
    admin = await setupAdmin(t);
  });
  afterEach(() => t.close());

  const createUser = async (username: string, role?: string) =>
    (
      await t.call<UserResult>("POST", "/api/v1/users", {
        token: admin.token,
        body: { username, displayName: username, role },
      })
    ).body;

  it("creates a user with a temporary password that must be changed before anything else", async () => {
    const created = await createUser("anna");
    expect(created.temporaryPassword).toMatch(/^[A-Za-z0-9]{16}$/);
    const anna = await login(t, "anna", created.temporaryPassword ?? "");

    // Allowed while the change is pending: me, change-password, logout. Everything else is refused.
    expect((await t.call("GET", "/api/v1/auth/me", { token: anna.token })).status).toBe(200);
    const blocked = await t.call<Err>("GET", "/api/v1/devices", { token: anna.token });
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("auth.password_change_required");

    await t.call("POST", "/api/v1/auth/change-password", {
      token: anna.token,
      body: { currentPassword: created.temporaryPassword, newPassword: "anna's own password" },
    });
    expect((await t.call("GET", "/api/v1/devices", { token: anna.token })).status).toBe(200);
  });

  it("refuses a duplicate username, and member access to the admin endpoints", async () => {
    const created = await createUser("anna");
    expect(
      (
        await t.call<Err>("POST", "/api/v1/users", {
          token: admin.token,
          body: { username: "Anna", displayName: "x" },
        })
      ).body.code,
    ).toBe("users.username_taken");
    const anna = await login(t, "anna", created.temporaryPassword ?? "");
    await t.call("POST", "/api/v1/auth/change-password", {
      token: anna.token,
      body: { currentPassword: created.temporaryPassword, newPassword: "anna's own password" },
    });
    const res = await t.call<Err>("GET", "/api/v1/users", { token: anna.token });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("auth.forbidden");
  });

  it("lists counts only", async () => {
    await createUser("anna");
    const list = await t.call<{ users: Record<string, unknown>[] }>("GET", "/api/v1/users", {
      token: admin.token,
    });
    expect(list.body.users.map((u) => u.username)).toEqual(["admin", "anna"]);
    expect(Object.keys(list.body.users[0] ?? {}).sort()).toEqual(
      [
        "createdAt",
        "deviceCount",
        "disabled",
        "displayName",
        "entryCount",
        "id",
        "mustChangePassword",
        "role",
        "storageBytes",
        "username",
      ].sort(),
    );
  });

  it("lets an admin change a user's name, their own included, and nothing else with it", async () => {
    const created = await createUser("anna");
    const renamed = await t.call<UserResult>("PATCH", `/api/v1/users/${created.user.id}`, {
      token: admin.token,
      body: { displayName: "  Anna K.  " },
    });
    expect(renamed.body.user).toMatchObject({
      displayName: "Anna K.",
      role: "member",
      disabled: false,
    });
    expect(renamed.body.temporaryPassword).toBeUndefined();
    const own = await t.call<UserResult>("PATCH", `/api/v1/users/${admin.me.user.id}`, {
      token: admin.token,
      body: { displayName: "The Admin" },
    });
    expect(own.body.user).toMatchObject({ displayName: "The Admin", role: "admin" });
    const empty = await t.call("PATCH", `/api/v1/users/${created.user.id}`, {
      token: admin.token,
      body: { displayName: "   " },
    });
    expect(empty.status).toBe(400);
  });

  it("blocks a disabled user on every request and lets them back in when enabled", async () => {
    const created = await createUser("anna");
    const anna = await login(t, "anna", created.temporaryPassword ?? "");
    await t.call("PATCH", `/api/v1/users/${created.user.id}`, {
      token: admin.token,
      body: { disabled: true },
    });
    expect((await t.call("GET", "/api/v1/auth/me", { token: anna.token })).status).toBe(401);
    expect(
      (
        await t.call("POST", "/api/v1/auth/login", {
          body: {
            username: "anna",
            password: created.temporaryPassword,
            deviceName: "x",
            platform: "macos",
          },
        })
      ).status,
    ).toBe(401);
    await t.call("PATCH", `/api/v1/users/${created.user.id}`, {
      token: admin.token,
      body: { disabled: false },
    });
    expect((await t.call("GET", "/api/v1/auth/me", { token: anna.token })).status).toBe(200);
  });

  it("never lets the last enabled admin be demoted or disabled", async () => {
    for (const body of [{ role: "member" }, { disabled: true }]) {
      const res = await t.call<Err>("PATCH", `/api/v1/users/${admin.me.user.id}`, {
        token: admin.token,
        body,
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("users.last_admin");
    }
    // With a second admin it is allowed.
    await createUser("boss", "admin");
    expect(
      (
        await t.call("PATCH", `/api/v1/users/${admin.me.user.id}`, {
          token: admin.token,
          body: { role: "member" },
        })
      ).status,
    ).toBe(200);
  });

  it("resets a password by signing the user out everywhere", async () => {
    const created = await createUser("anna");
    const anna = await login(t, "anna", created.temporaryPassword ?? "");
    const reset = await t.call<UserResult>("PATCH", `/api/v1/users/${created.user.id}`, {
      token: admin.token,
      body: { resetPassword: true },
    });
    expect(reset.body.temporaryPassword).not.toBe(created.temporaryPassword);
    expect(reset.body.user.deviceCount).toBe(0);
    expect((await t.call("GET", "/api/v1/auth/me", { token: anna.token })).status).toBe(401);
    await login(t, "anna", reset.body.temporaryPassword ?? "");
  });

  it("answers 404 for an unknown user id", async () => {
    expect(
      (
        await t.call("PATCH", "/api/v1/users/0190a1b2-0000-7000-8000-00000000dead", {
          token: admin.token,
          body: { disabled: true },
        })
      ).status,
    ).toBe(404);
  });
});

describe("devices", () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(() => t.close());

  it("lists the caller's devices, marks the current one, renames and revokes", async () => {
    const phone = await setupAdmin(t, "Phone");
    const mac = await login(t, ADMIN.username, ADMIN.password, "Mac");
    const list = await t.call<{ devices: { id: string; name: string; current: boolean }[] }>(
      "GET",
      "/api/v1/devices",
      { token: mac.token },
    );
    expect(list.body.devices.map((d) => [d.name, d.current])).toEqual([
      ["Phone", false],
      ["Mac", true],
    ]);

    const renamed = await t.call<{ name: string }>(
      "PATCH",
      `/api/v1/devices/${phone.me.device.id}`,
      { token: mac.token, body: { name: "Old phone" } },
    );
    expect(renamed.body.name).toBe("Old phone");

    expect(
      (await t.call("DELETE", `/api/v1/devices/${phone.me.device.id}`, { token: mac.token }))
        .status,
    ).toBe(204);
    expect((await t.call("GET", "/api/v1/auth/me", { token: phone.token })).status).toBe(401);
    expect(
      (await t.call("DELETE", `/api/v1/devices/${phone.me.device.id}`, { token: mac.token }))
        .status,
    ).toBe(404);
    // A signed-out device is not renamed either.
    expect(
      (
        await t.call("PATCH", `/api/v1/devices/${phone.me.device.id}`, {
          token: mac.token,
          body: { name: "Gone" },
        })
      ).status,
    ).toBe(404);
    const names = t.app.get<Db>(DB).select({ name: devices.name }).from(devices).all();
    expect(names.map((d) => d.name).sort()).toEqual(["Mac", "Old phone"]);
  });

  it("answers 400 for a device or user id that is not a UUID", async () => {
    const { token } = await setupAdmin(t);
    const cases = [
      ["PATCH", "/api/v1/devices/not-an-id", { name: "x" }],
      ["DELETE", "/api/v1/devices/not-an-id", undefined],
      ["PATCH", "/api/v1/users/not-an-id", { displayName: "x" }],
    ] as const;
    for (const [method, path, body] of cases)
      expect((await t.call(method, path, { token, body })).status, `${method} ${path}`).toBe(400);
  });

  it("records the client version and last-seen time, at most once a minute", async () => {
    const { token } = await setupAdmin(t);
    const seen = async () =>
      (
        await t.call<{ devices: { lastSeenAt: string; clientVersion: string }[] }>(
          "GET",
          "/api/v1/devices",
          { token, headers: { "X-Client-Version": "0.2.0" } },
        )
      ).body.devices[0];
    expect((await seen())?.lastSeenAt).toBe("2026-11-11T10:00:00.000Z");
    t.clock.advance(30_000);
    expect((await seen())?.lastSeenAt).toBe("2026-11-11T10:00:00.000Z");
    t.clock.advance(31_000);
    await seen(); // this request is the one that updates it
    const after = await seen();
    expect(after?.lastSeenAt).toBe("2026-11-11T10:01:01.000Z");
    expect(after?.clientVersion).toBe("0.2.0");
  });
});
