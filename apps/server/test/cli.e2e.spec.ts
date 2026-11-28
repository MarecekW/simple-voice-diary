import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCommand } from "../src/cli/commands.js";
import {
  ADMIN,
  createEntry,
  createTestApp,
  id,
  login,
  pull,
  setupAdmin,
  type Session,
  type TestApp,
} from "./harness.js";

describe("operator CLI, against a running server's data directory", () => {
  let t: TestApp;
  let me: Session;
  let out: string[];
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
    out = [];
  });
  afterEach(() => t.close());
  const cli = (...args: string[]) => runCommand(args, t.dataDir, (line) => out.push(line));

  it("reset-password gives a temporary password and signs the user out everywhere", async () => {
    expect(await cli("reset-password", "ADMIN")).toBe(0);
    const password = /: (\S{16})$/.exec(out[0] ?? "")?.[1] ?? "";
    expect(password).toHaveLength(16);

    expect((await t.call("GET", "/api/v1/auth/me", { token: me.token })).status).toBe(401);
    expect(
      (
        await t.call("POST", "/api/v1/auth/login", {
          body: {
            username: ADMIN.username,
            password: ADMIN.password,
            deviceName: "x",
            platform: "macos",
          },
        })
      ).status,
    ).toBe(401);
    const session = await login(t, ADMIN.username, password);
    const blocked = await t.call<{ code: string }>("GET", "/api/v1/devices", {
      token: session.token,
    });
    expect(blocked.body.code).toBe("auth.password_change_required");
  });

  it("reset-password reports an unknown user and missing argument", async () => {
    expect(await cli("reset-password", "nobody")).toBe(1);
    expect(out[0]).toContain('No user named "nobody"');
    expect(await cli("reset-password")).toBe(1);
  });

  it("reset-sync-epoch makes the next pull answer resync with the new epoch", async () => {
    await createEntry(t, me.token, id(1));
    const before = (await pull(t, me.token, { since: 0 })).body;
    expect(await cli("reset-sync-epoch")).toBe(0);
    const epoch = /: (\S+)$/.exec(out[0] ?? "")?.[1];

    const stale = await t.call<{ code: string; details: { epoch: string } }>(
      "GET",
      "/api/v1/sync/changes",
      {
        token: me.token,
        query: { since: before.nextSince, epoch: before.epoch },
      },
    );
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "sync.resync", details: { epoch } });
    const fresh = await pull(t, me.token, { since: 0, epoch: epoch ?? "" });
    expect(fresh.body.changes).toHaveLength(1);
  });

  it("prints usage for help and for an unknown command", async () => {
    expect(await cli("help")).toBe(0);
    expect(await cli("frobnicate")).toBe(1);
    expect(out.join("\n")).toContain("reset-sync-epoch");
  });
});
