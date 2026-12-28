// E2E test harness. Starts the real application on a temporary data directory and gives
// tests a small HTTP client. Every response is checked against the contract the code
// declares: a status the operation does not document, or a body that does not match its
// schema, fails the test.
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NestExpressApplication } from "@nestjs/platform-express";
import { Ajv, type ValidateFunction } from "ajv";
import addFormats from "ajv-formats";
import { type DestinationStream } from "pino";
import { createApp } from "../src/app.js";
import { Clock } from "../src/common/clock.js";
import { Disk } from "../src/common/disk.js";
import { loadConfig, type Config } from "../src/config/config.js";
import { buildStrictOpenApiDocument } from "../src/openapi.js";
import { SERVER_VERSION } from "../src/version.js";

/** A clock tests can set and advance. */
class TestClock extends Clock {
  private current = new Date("2026-11-11T10:00:00.000Z");

  override now(): Date {
    return new Date(this.current);
  }

  set(iso: string): void {
    this.current = new Date(iso);
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

/** A data disk tests can fill: plenty of room until a test says otherwise. */
class TestDisk extends Disk {
  freeBytes = 100 * 1024 ** 3;
  totalBytes = 200 * 1024 ** 3;

  override space(): { freeBytes: number; totalBytes: number } {
    return { freeBytes: this.freeBytes, totalBytes: this.totalBytes };
  }
}

export type ApiResult<T = unknown> = { status: number; body: T; headers: Headers };

export type CallOptions = {
  token?: string;
  body?: unknown;
  query?: Record<string, string | number>;
  headers?: Record<string, string>;
  /** Raw body for uploads; sent as-is. */
  raw?: Uint8Array;
  /** Set to false for a call that deliberately leaves the contract (e.g. an unknown route). */
  contract?: boolean;
};

export type TestApp = {
  app: NestExpressApplication;
  base: string;
  dataDir: string;
  clock: TestClock;
  disk: TestDisk;
  call<T = unknown>(method: string, path: string, options?: CallOptions): Promise<ApiResult<T>>;
  close(): Promise<void>;
};

type Json = Record<string, unknown>;

function contractChecker(
  doc: Json,
): (method: string, path: string, status: number, body: unknown) => void {
  const ajv = new Ajv({ strict: false, allErrors: true });
  addFormats.default(ajv);
  ajv.addFormat("int64", true);
  ajv.addFormat("binary", true);
  const schemas = ((doc.components as Json | undefined)?.schemas ?? {}) as Json;
  for (const [name, schema] of Object.entries(schemas))
    ajv.addSchema(schema as Json, `#/components/schemas/${name}`);
  const cache = new Map<string, ValidateFunction>();

  const paths = Object.entries(doc.paths as Record<string, Record<string, Json>>).map(
    ([template, methods]) => ({
      regex: new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`),
      template,
      methods,
    }),
  );

  return (method, path, status, body) => {
    const match = paths.find(
      (p) => p.regex.test(path) && p.methods[method.toLowerCase()] !== undefined,
    );
    if (match === undefined) throw new Error(`contract: ${method} ${path} is not in the contract`);
    const responses = match.methods[method.toLowerCase()]?.responses as Record<string, Json>;
    const response = responses[String(status)];
    if (response === undefined) {
      throw new Error(
        `contract: ${method} ${match.template} answered ${status}, which it does not document`,
      );
    }
    const schema = (
      (response.content as Json | undefined)?.["application/json"] as Json | undefined
    )?.schema;
    if (schema === undefined) return;
    const key = `${method} ${match.template} ${status}`;
    let validate = cache.get(key);
    if (validate === undefined) {
      // References point at schemas registered above under their OpenAPI path.
      validate = ajv.compile(schema as Json);
      cache.set(key, validate);
    }
    if (!validate(body)) {
      throw new Error(
        `contract: ${key} body does not match its schema:\n${ajv.errorsText(validate.errors, { separator: "\n" })}\n${JSON.stringify(body)}`,
      );
    }
  };
}

export async function createTestApp(
  overrides: Partial<Config> = {},
  // The log goes to stdout unless a test reads it. The logger is one per process (per test
  // file): only the first app a file creates decides its level and destination.
  options: { logStream?: DestinationStream } = {},
): Promise<TestApp> {
  // A dot-folder, where people do keep data: a file under one must be served like any other.
  const dataDir = mkdtempSync(join(tmpdir(), ".svd-e2e-"));
  const clock = new TestClock();
  const config = { ...loadConfig({}), dataDir, logLevel: "warn" as const, ...overrides };
  const disk = new TestDisk(config);
  const app = await createApp(
    // Warnings are shown: a job that failed and will be retried says why, which explains a
    // test that finds an entry still "processing".
    config,
    // Jobs run only when a test runs them (`drain`). The server's own poll could take a job
    // first on a busy machine, and `drain` would then find nothing to do.
    { clock, disk, autoRunJobs: false, logStream: options.logStream },
  );
  await app.listen(0, "127.0.0.1");
  // On a busy machine an idle connection could be closed just as the next request goes out on it.
  app.getHttpServer().keepAliveTimeout = 0;
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const check = contractChecker(buildStrictOpenApiDocument(app) as unknown as Json);

  return {
    app,
    base,
    dataDir,
    clock,
    disk,
    async call<T>(method: string, path: string, options: CallOptions = {}): Promise<ApiResult<T>> {
      const url = new URL(base + path);
      for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, String(v));
      const headers: Record<string, string> = {
        "X-Client-Version": SERVER_VERSION,
        ...options.headers,
      };
      if (options.token !== undefined) headers.Authorization = `Bearer ${options.token}`;
      let payload: string | Uint8Array | undefined;
      if (options.raw !== undefined) payload = options.raw;
      else if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
        payload = JSON.stringify(options.body);
      }
      const res = await fetch(url, { method, headers, body: payload as never });
      const text = await res.text();
      const isJson = (res.headers.get("content-type") ?? "").includes("application/json");
      const body = (isJson && text !== "" ? JSON.parse(text) : text) as T;
      if (options.contract !== false) check(method, url.pathname, res.status, body);
      return { status: res.status, body, headers: res.headers };
    },
    async close(): Promise<void> {
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export type Session = {
  token: string;
  me: { user: { id: string; username: string; role: string }; device: { id: string } };
};

export const ADMIN = { username: "admin", displayName: "Alex", password: "correct horse battery" };

/** Registers the first account (the admin) and returns its session. */
export async function setupAdmin(t: TestApp, deviceName = "Phone"): Promise<Session> {
  const res = await t.call<Session>("POST", "/api/v1/setup/register", {
    body: { ...ADMIN, deviceName, platform: "android" },
  });
  if (res.status !== 200)
    throw new Error(`setup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

export async function login(
  t: TestApp,
  username: string,
  password: string,
  deviceName = "Mac",
): Promise<Session> {
  const res = await t.call<Session>("POST", "/api/v1/auth/login", {
    body: { username, password, deviceName, platform: "macos" },
  });
  if (res.status !== 200)
    throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/** Creates a member through the admin API, signs them in and replaces the temporary password. */
export async function addMember(
  t: TestApp,
  adminToken: string,
  username: string,
): Promise<Session> {
  const created = await t.call<{ temporaryPassword: string }>("POST", "/api/v1/users", {
    token: adminToken,
    body: { username, displayName: username },
  });
  const session = await login(t, username, created.body.temporaryPassword, `${username}'s phone`);
  await t.call("POST", "/api/v1/auth/change-password", {
    token: session.token,
    body: {
      currentPassword: created.body.temporaryPassword,
      newPassword: `${username}'s own password`,
    },
  });
  return session;
}

/** A deterministic UUID for tests: `id(1)`, `id(2)`, … */
export const id = (n: number): string => `0190a1b2-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const NEW_ENTRY = {
  pinnedAt: "2026-11-10T08:00:00.000Z",
  pinnedTz: "Europe/Bratislava",
  recordedAt: "2026-11-10T08:00:00.000Z",
  recordedTz: "Europe/Bratislava",
};

export type EntryBody = {
  entry: {
    id: string;
    title: string | null;
    note: string | null;
    tags: string[];
    version: number;
    deletedAt: string | null;
    pinnedLocalDate: string;
    recordedAt: string;
    audioStatus: string;
    audioDurationMs: number | null;
    audioLoudnessLufs: number | null;
    audioSize: number | null;
    audioSha256: string | null;
  };
};

let mutationCounter = 1000;
/** A fresh mutation id. */
export const mid = (): string => id(mutationCounter++);

/** Creates an entry and returns the response. */
export function createEntry(
  t: TestApp,
  token: string,
  entryId: string,
  extra: Record<string, unknown> = {},
) {
  return t.call<EntryBody>("PUT", `/api/v1/entries/${entryId}`, {
    token,
    body: { mutationId: mid(), fields: { ...NEW_ENTRY, ...extra } },
  });
}

export type Change = {
  kind: string;
  seq: number;
  data?: Record<string, unknown>;
  id?: string;
  name?: string;
};
export type Page = { epoch: string; changes: Change[]; nextSince: number; hasMore: boolean };

export function pull(t: TestApp, token: string, query: Record<string, string | number>) {
  return t.call<Page>("GET", "/api/v1/sync/changes", { token, query });
}
