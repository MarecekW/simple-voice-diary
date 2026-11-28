import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { pathOf, pinoLevel, requestLevel, safeError, scrub } from "./logger.config.js";

type Req = Parameters<typeof requestLevel>[0];
type Res = Parameters<typeof requestLevel>[1];
const req = (method: string, url: string) => ({ method, url, originalUrl: url }) as Req;
const res = (statusCode: number) => ({ statusCode }) as Res;

describe("logger config", () => {
  it("maps the documented LOG_LEVEL values to pino's", () => {
    expect(pinoLevel("log")).toBe("info");
    expect(pinoLevel("verbose")).toBe("trace");
    expect(pinoLevel("warn")).toBe("warn");
    expect(pinoLevel("info")).toBe("info");
    expect(pinoLevel("silent")).toBe("silent");
  });

  it("gives a request line the level its answer deserves", () => {
    expect(requestLevel(req("PUT", "/api/v1/entries/x"), res(200))).toBe("info");
    expect(requestLevel(req("PUT", "/api/v1/entries/x"), res(404))).toBe("info");
    expect(requestLevel(req("GET", "/api/v1/auth/me"), res(426))).toBe("info");
    expect(requestLevel(req("POST", "/api/v1/auth/login"), res(429))).toBe("warn");
    expect(requestLevel(req("GET", "/api/v1/admin/status"), res(403))).toBe("warn");
    expect(requestLevel(req("PUT", "/api/v1/entries/x/audio"), res(507))).toBe("error");
    expect(requestLevel(req("GET", "/api/v1/sync/changes"), res(500))).toBe("error");
    // Polled every minute: quiet when it works, seen when it does not.
    expect(requestLevel(req("GET", "/api/v1/sync/changes?since=4"), res(200))).toBe("debug");
    expect(requestLevel(req("GET", "/api/v1/auth/me"), res(200))).toBe("debug");
    expect(requestLevel(req("GET", "/api/v1/sync/changes"), res(409))).toBe("info");
  });

  it("drops the query string", () => {
    expect(pathOf("/api/v1/sync/changes?since=4&epoch=x")).toBe("/api/v1/sync/changes");
    expect(pathOf(undefined)).toBe("");
  });

  it("keeps a failed query's statement and values out of an error", () => {
    const db = drizzle(new Database(":memory:"));
    db.run(sql`create table t (title text not null unique)`);
    db.run(sql`insert into t values (${"SECRET-TITLE"})`);
    let caught: unknown;
    try {
      db.run(sql`insert into t values (${"SECRET-TITLE"})`);
    } catch (error) {
      caught = error;
    }
    const safe = safeError(caught);
    expect(JSON.stringify(safe)).not.toContain("SECRET");
    expect(safe).toMatchObject({ cause: { code: "SQLITE_CONSTRAINT_UNIQUE" } });
    // The form other Drizzle versions use, with the values in the message.
    const listed = new Error("Failed query: insert into t values (?)\nparams: SECRET-TITLE");
    listed.name = "DrizzleQueryError";
    expect(JSON.stringify(safeError(listed))).not.toContain("SECRET");
  });

  it("keeps no line of a message in the stack, even one shaped like a frame", () => {
    const note = "Dear diary\n    at SECRET-FRAME (file:///x.js:1:2)\n    at SECRET-TWO";
    const listed = new Error(`Failed query: insert into entries values (?)\nparams: ${note}`);
    listed.name = "DrizzleQueryError";
    const wrapped = new Error("Write failed", { cause: listed });
    for (const error of [listed, wrapped])
      expect(JSON.stringify(safeError(error))).not.toContain("SECRET");
    expect(String(safeError(listed).stack)).toMatch(/^at /);
  });

  it("drops a JSON parse error's message, which quotes its input", () => {
    let caught: unknown;
    try {
      JSON.parse('{"displayName": "SECRET-NAME"');
    } catch (error) {
      caught = error;
    }
    expect(JSON.stringify(safeError(caught))).not.toContain("SECRET");
  });

  it("takes paths and hashes out of a message, keeps the error's kind and its frames", () => {
    class PermanentJobError extends Error {}
    const hash = "a".repeat(64);
    const error = new PermanentJobError(
      `Could not convert the upload: /data/uploads/u/e/upload-${hash}.aac: Invalid data`,
    );
    const safe = safeError(error);
    expect(safe.type).toBe("PermanentJobError");
    expect(safe.message).toBe("Could not convert the upload: <path>: Invalid data");
    expect(String(safe.stack)).toMatch(/^at /);
    expect(JSON.stringify(safe)).not.toContain(hash);
    // pino hands the serializer its own rendering, with the error as `raw`.
    expect(safeError({ type: "Error", message: hash, raw: error }).message).toBe(safe.message);
    expect(scrub(`x ${"b".repeat(40)}`)).toBe("x <hex>");
  });
});
