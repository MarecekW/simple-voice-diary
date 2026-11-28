import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, readMeta, writeMeta } from "../src/db/database.js";
import { MIN_CLIENT_VERSION, SERVER_VERSION } from "../src/version.js";
import { createTestApp, type TestApp } from "./harness.js";

describe("GET /healthz", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it("answers without authentication, outside the /api/v1 prefix", async () => {
    const res = await t.call("GET", "/healthz");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "ok",
      version: SERVER_VERSION,
      apiVersion: "v1",
      minClientVersion: MIN_CLIENT_VERSION,
      serverTime: "2026-11-11T10:00:00.000Z",
    });
    // Stable for the life of the data directory; clients key their local database by it.
    const { instanceId } = res.body as { instanceId: string };
    expect(instanceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(((await t.call("GET", "/healthz")).body as { instanceId: string }).instanceId).toBe(
      instanceId,
    );
  });

  it("answers unknown API paths with a 404 in the error shape", async () => {
    const res = await t.call<Record<string, unknown>>("GET", "/api/v1/nope", { contract: false });
    expect(res.status).toBe(404);
    expect(Object.keys(res.body).sort()).toEqual(["code", "message"]);
    expect(res.body.code).toBe("not_found");
  });

  it("says in plain text at / that it is up, and answers other paths in the error shape", async () => {
    const root = await t.call<string>("GET", "/", { contract: false });
    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(root.body).toBe("Simple Voice Diary server: OK\n");

    const other = await t.call<Record<string, unknown>>("GET", "/wp-login.php", {
      contract: false,
    });
    expect(other.status).toBe(404);
    expect(other.body).toEqual({ code: "not_found", message: "Not found" });
  });

  it("sends the security headers and nothing that names the stack, on every answer", async () => {
    for (const path of ["/", "/healthz", "/api/v1/nope", "/nope"]) {
      const { headers } = await t.call("GET", path, { contract: false });
      expect(headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("referrer-policy")).toBe("no-referrer");
      expect(headers.get("cross-origin-resource-policy")).toBe("same-origin");
      expect(headers.get("cross-origin-opener-policy")).toBe("same-origin");
      expect(headers.get("cache-control")).toBe("private, no-store");
      expect(headers.get("x-powered-by")).toBeNull();
      expect(headers.get("server")).toBeNull();
      expect(headers.get("etag")).toBeNull();
    }
  });

  it("allows no other site's page to call it (no CORS)", async () => {
    const res = await t.call("OPTIONS", "/api/v1/auth/login", {
      contract: false,
      headers: { Origin: "https://example.com", "Access-Control-Request-Method": "POST" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("the oldest app the server accepts", () => {
  it("is the release's, applied at every start over what the database had", () => {
    const dir = mkdtempSync(join(tmpdir(), "svd-min-"));
    try {
      const first = openDatabase(dir);
      writeMeta(first.db, "min_client_version", "0.0.1");
      first.close();
      const again = openDatabase(dir);
      expect(readMeta(again.db, "min_client_version")).toBe(MIN_CLIENT_VERSION);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
