import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeMeta } from "../src/db/database.js";
import { DB } from "../src/db/database.js";
import { ADMIN, createTestApp, login, setupAdmin, type TestApp } from "./harness.js";
import { SERVER_VERSION } from "../src/version.js";

type Err = { code: string; message: string; details?: Record<string, unknown> };

describe("setup and authentication", () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(() => t.close());

  it("lets the first registration create the admin, then closes registration", async () => {
    expect((await t.call("GET", "/api/v1/setup/status")).body).toEqual({ needsSetup: true });
    const session = await setupAdmin(t);
    expect(session.me.user.role).toBe("admin");
    expect(session.token.length).toBeGreaterThan(30);
    expect((await t.call("GET", "/api/v1/setup/status")).body).toEqual({ needsSetup: false });

    const second = await t.call<Err>("POST", "/api/v1/setup/register", {
      body: {
        username: "eve",
        displayName: "Eve",
        password: "another long password",
        deviceName: "x",
        platform: "android",
      },
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("setup.done");
  });

  it("creates exactly one admin when two registrations race", async () => {
    const attempt = (username: string) =>
      t.call("POST", "/api/v1/setup/register", {
        body: {
          username,
          displayName: username,
          password: "a long enough password",
          deviceName: "x",
          platform: "android",
        },
      });
    const results = await Promise.all([attempt("alice"), attempt("bob")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("rejects a body with an unknown field and names it", async () => {
    const res = await t.call<Err>("POST", "/api/v1/setup/register", {
      body: { ...ADMIN, deviceName: "x", platform: "android", role: "admin" },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("request.invalid");
    expect(JSON.stringify(res.body.details)).toContain("role");
  });

  it("takes JSON only: a form post to sign in is refused", async () => {
    const res = await fetch(`${t.base}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Client-Version": SERVER_VERSION,
      },
      body: "username=admin&password=correct-horse-battery&deviceName=x&platform=macos",
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("request.invalid");
  });

  it("gives the same answer for an unknown user and a wrong password", async () => {
    await setupAdmin(t);
    const attempt = (username: string, password: string) =>
      t.call<Err>("POST", "/api/v1/auth/login", {
        body: { username, password, deviceName: "x", platform: "macos" },
      });
    const wrongPassword = await attempt(ADMIN.username, "not the password");
    const unknownUser = await attempt("nobody", "not the password");
    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(unknownUser.body).toEqual(wrongPassword.body);
  });

  it("signs a second device in and reports the caller, device and limits", async () => {
    await setupAdmin(t);
    const mac = await login(t, "  Admin ", ADMIN.password); // usernames are trimmed and lower-cased
    const me = await t.call<Record<string, Record<string, unknown>>>("GET", "/api/v1/auth/me", {
      token: mac.token,
    });
    expect(me.status).toBe(200);
    expect(me.body.user?.username).toBe("admin");
    expect(me.body.device?.platform).toBe("macos");
    expect(me.body.limits).toEqual({
      maxUploadMb: 200,
      maxRecordingSeconds: 28800,
      titleMaxLength: 80,
      noteMaxLength: 20000,
      tagMaxLength: 30,
      tagsPerEntry: 30,
    });
    expect(me.body.settings?.playbackGapMs).toBe(1000);
  });

  it("requires a token, and a client version that is present and new enough", async () => {
    const { token } = await setupAdmin(t);
    expect((await t.call<Err>("GET", "/api/v1/auth/me")).body.code).toBe("auth.required");
    expect((await t.call<Err>("GET", "/api/v1/auth/me", { token: "wrong" })).status).toBe(401);

    const noVersion = await t.call<Err>("GET", "/api/v1/auth/me", {
      token,
      headers: { "X-Client-Version": "" },
    });
    expect(noVersion.status).toBe(400);
    expect(noVersion.body.code).toBe("client.version_required");

    writeMeta(t.app.get(DB), "min_client_version", "2.0.0");
    const old = await t.call<Err>("GET", "/api/v1/auth/me", { token });
    expect(old.status).toBe(426);
    expect(old.body.details).toEqual({ minClientVersion: "2.0.0" });
    // Health and setup stay reachable for an outdated client.
    expect(
      (await t.call("GET", "/healthz", { headers: { "X-Client-Version": "0.0.1" } })).status,
    ).toBe(200);
  });

  it("revokes the token on logout", async () => {
    const { token } = await setupAdmin(t);
    expect((await t.call("POST", "/api/v1/auth/logout", { token })).status).toBe(204);
    expect((await t.call("GET", "/api/v1/auth/me", { token })).status).toBe(401);
  });

  it("changes the password only with the current one", async () => {
    const { token } = await setupAdmin(t);
    const wrong = await t.call<Err>("POST", "/api/v1/auth/change-password", {
      token,
      body: { currentPassword: "nope", newPassword: "a brand new password" },
    });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe("auth.wrong_password");

    const tooShort = await t.call<Err>("POST", "/api/v1/auth/change-password", {
      token,
      body: { currentPassword: ADMIN.password, newPassword: "short" },
    });
    expect(tooShort.body.code).toBe("request.invalid");

    const ok = await t.call("POST", "/api/v1/auth/change-password", {
      token,
      body: { currentPassword: ADMIN.password, newPassword: "a brand new password" },
    });
    expect(ok.status).toBe(204);
    await login(t, ADMIN.username, "a brand new password");
  });

  it("rate-limits repeated logins for one address and username", async () => {
    await setupAdmin(t);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await t.call("POST", "/api/v1/auth/login", {
        body: { username: ADMIN.username, password: "wrong", deviceName: "x", platform: "macos" },
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
    // A different username from the same address is not locked out.
    const other = await t.call("POST", "/api/v1/auth/login", {
      body: { username: "someone-else", password: "wrong", deviceName: "x", platform: "macos" },
    });
    expect(other.status).toBe(401);
  });
});

describe("settings", () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(() => t.close());

  it("changes the listed keys and the display name, last write wins per key", async () => {
    const { token } = await setupAdmin(t);
    const res = await t.call<Record<string, Record<string, unknown>>>(
      "PATCH",
      "/api/v1/me/settings",
      {
        token,
        body: { displayName: "Alex K.", timezone: "Europe/Bratislava", playbackGapMs: 1200 },
      },
    );
    expect(res.status).toBe(200);
    expect(res.body.user?.displayName).toBe("Alex K.");
    expect(res.body.settings).toMatchObject({
      timezone: "Europe/Bratislava",
      playbackGapMs: 1200,
      theme: "system",
    });

    const second = await t.call<Record<string, Record<string, unknown>>>(
      "PATCH",
      "/api/v1/me/settings",
      {
        token,
        body: { theme: "dark" },
      },
    );
    expect(second.body.settings).toMatchObject({
      timezone: "Europe/Bratislava",
      playbackGapMs: 1200,
      theme: "dark",
    });
  });

  it("rejects server-owned and unknown keys and invalid values", async () => {
    const { token } = await setupAdmin(t);
    for (const body of [
      { backgroundVersion: 9 },
      { nonsense: true },
      { timezone: "Mars/Olympus" },
      { playbackGapMs: -1 },
    ]) {
      const res = await t.call<Err>("PATCH", "/api/v1/me/settings", { token, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.code).toBe("request.invalid");
    }
  });
});
