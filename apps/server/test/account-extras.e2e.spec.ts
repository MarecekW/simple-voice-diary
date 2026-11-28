import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BackgroundController } from "../src/account/background.controller.js";
import { RESERVE_BYTES } from "../src/common/disk.js";
import { audioFileNames, sanitizeFileName } from "../src/export/file-names.js";
import { JobRunner } from "../src/jobs/job-runner.js";
import { adts, image, imageSize, sha256 } from "./audio-fixtures.js";
import {
  addMember,
  createEntry,
  createTestApp,
  id,
  mid,
  pull,
  setupAdmin,
  type Session,
  type TestApp,
} from "./harness.js";
import { SERVER_VERSION } from "../src/version.js";

type MeBody = { settings: { backgroundVersion: number } };
type Err = { code: string };

describe("background image", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
  });
  afterEach(() => t.close());

  const put = (bytes: Uint8Array, type = "image/jpeg", token = me.token) =>
    t.call<MeBody & Err>("PUT", "/api/v1/me/background", {
      token,
      raw: bytes,
      headers: { "Content-Type": type },
    });
  const get = async (size: string, token = me.token) => {
    const res = await fetch(`${t.base}/api/v1/me/background?size=${size}`, {
      headers: { Authorization: `Bearer ${token}`, "X-Client-Version": SERVER_VERSION },
    });
    return {
      status: res.status,
      type: res.headers.get("content-type"),
      bytes: new Uint8Array(await res.arrayBuffer()),
    };
  };

  it("re-encodes an upload into two sizes without its metadata, and bumps the version", async () => {
    const original = image("jpg", 3000, 2000);
    expect(Buffer.from(original).includes("SECRET-LOCATION")).toBe(true);

    const res = await put(original);
    expect(res.status).toBe(200);
    expect(res.body.settings.backgroundVersion).toBe(1);

    const lg = await get("lg");
    const sm = await get("sm");
    expect(lg.type).toBe("image/jpeg");
    expect(imageSize(lg.bytes)).toEqual({ width: 2400, height: 1600 });
    expect(imageSize(sm.bytes)).toEqual({ width: 800, height: 533 });
    for (const out of [lg.bytes, sm.bytes])
      expect(Buffer.from(out).includes("SECRET-LOCATION")).toBe(false);

    // Other devices learn about it through sync.
    const log = await pull(t, me.token, { since: 0 });
    expect(log.body.changes.at(-1)).toMatchObject({
      kind: "settings.upsert",
      data: { settings: { backgroundVersion: 1 } },
    });
  });

  it("takes two uploads at once, one after the other, and leaves one background", async () => {
    const [a, b] = await Promise.all([
      put(image("jpg", 1200, 800)),
      put(image("png", 900, 600), "image/png"),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.settings.backgroundVersion, b.body.settings.backgroundVersion].sort()).toEqual([
      1, 2,
    ]);
    expect(readdirSync(join(t.dataDir, "users", me.me.user.id)).sort()).toEqual([
      "background-lg.jpg",
      "background-sm.jpg",
    ]);
    const lg = await get("lg");
    expect(lg.bytes.length).toBeGreaterThan(0);
    expect(lg.type).toBe("image/jpeg");
  });

  it("decodes nothing more once the server is stopping", async () => {
    t.app.get(BackgroundController).onApplicationShutdown();
    const res = await put(image("jpg", 400, 300));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("server.stopping");
    expect(readdirSync(join(t.dataDir, "users", me.me.user.id))).toEqual([]);
  });

  it("refuses an image when the disk has no room for it", async () => {
    const bytes = image("jpg", 400, 300);
    t.disk.freeBytes = RESERVE_BYTES + bytes.length * 2;
    const res = await put(bytes);
    expect(res.status).toBe(507);
    expect(res.body.code).toBe("storage.full");
  });

  it("asks a device to check again with the server before showing a cached image", async () => {
    await put(image("jpg", 100, 100));
    const res = await fetch(`${t.base}/api/v1/me/background?size=sm`, {
      headers: { Authorization: `Bearer ${me.token}`, "X-Client-Version": SERVER_VERSION },
    });
    expect(res.headers.get("cache-control")).toBe("private, no-cache");
  });

  it("accepts PNG, never enlarges a small image, and gives a new version after delete and re-upload", async () => {
    await put(image("png", 400, 300), "image/png");
    expect(imageSize((await get("lg")).bytes)).toEqual({ width: 400, height: 300 });

    const cleared = await t.call<MeBody>("DELETE", "/api/v1/me/background", { token: me.token });
    expect(cleared.body.settings.backgroundVersion).toBe(0);
    expect((await get("lg")).status).toBe(404);

    // Not 1 again: a device that cached version 1 must see that the image changed.
    expect((await put(image("jpg", 100, 100))).body.settings.backgroundVersion).toBe(2);
  });

  it("goes by the bytes, not the declared type, and refuses what is not a JPEG or PNG", async () => {
    const notAnImage = await put(
      new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"),
      "image/png",
    );
    expect(notAnImage.status).toBe(415);
    expect(notAnImage.body.code).toBe("image.unsupported");

    const brokenJpeg = await put(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]));
    expect(brokenJpeg.status).toBe(422);
    expect((await get("lg")).status).toBe(404);
    expect(
      (await t.call("GET", "/api/v1/me/background", { token: me.token, query: { size: "huge" } }))
        .status,
    ).toBe(400);
  });

  it("keeps each user's image to themselves", async () => {
    await put(image("jpg", 100, 100));
    const other = await addMember(t, me.token, "anna");
    expect((await get("lg", other.token)).status).toBe(404);
  });
});

describe("export", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
  });
  afterEach(() => t.close());

  it("streams a ZIP with audio, entries.json and a Markdown file per day, without the trash", async () => {
    await createEntry(t, me.token, id(1), { title: "Morning: walk/run?", note: "Cold but good." });
    await t.call("PUT", `/api/v1/entries/${id(1)}`, {
      token: me.token,
      body: { mutationId: mid(), tagsAdd: ["Walk"] },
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
    await t.app.get(JobRunner).drain();
    await createEntry(t, me.token, id(2), {
      title: "No audio yet",
      pinnedAt: "2026-11-10T19:00:00.000Z",
    });
    await createEntry(t, me.token, id(3), { title: "Trashed" });
    await t.call("DELETE", `/api/v1/entries/${id(3)}`, {
      token: me.token,
      query: { mutationId: mid() },
    });
    const other = await addMember(t, me.token, "anna");
    await createEntry(t, other.token, id(50), { title: "Someone else's" });

    const res = await fetch(`${t.base}/api/v1/export`, {
      headers: { Authorization: `Bearer ${me.token}`, "X-Client-Version": SERVER_VERSION },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");

    const dir = mkdtempSync(join(tmpdir(), "svd-export-"));
    try {
      writeFileSync(join(dir, "export.zip"), new Uint8Array(await res.arrayBuffer()));
      const unzip = (args: string[]) =>
        spawnSync("unzip", [...args, join(dir, "export.zip")], {
          encoding: "utf8",
          maxBuffer: 1e8,
        });
      const names = unzip(["-Z1"]).stdout.trim().split("\n").sort();
      expect(names).toEqual([
        "audio/2026-11-10_09-00_Morning walk run.m4a",
        "days/2026-11-10.md",
        "entries.json",
      ]);

      const manifest = JSON.parse(
        spawnSync("unzip", ["-p", join(dir, "export.zip"), "entries.json"], { encoding: "utf8" })
          .stdout,
      ) as {
        entries: { title: string; audioFile: string | null }[];
        tags: { name: string; displayName: string }[];
      };
      expect(manifest.entries.map((e) => [e.title, e.audioFile])).toEqual([
        ["Morning: walk/run?", "audio/2026-11-10_09-00_Morning walk run.m4a"],
        ["No audio yet", null],
      ]);
      expect(manifest.tags).toEqual([{ name: "walk", displayName: "Walk", color: null }]);

      const day = spawnSync("unzip", ["-p", join(dir, "export.zip"), "days/2026-11-10.md"], {
        encoding: "utf8",
      }).stdout;
      expect(day).toContain("## 09:00 · Morning: walk/run?");
      expect(day).toContain("Tags: Walk");
      expect(day).toContain("Cold but good.");
      expect(day).toContain("## 20:00 · No audio yet");
      expect(day).not.toContain("Trashed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ends the download when a stored file cannot be read, and goes on serving", async () => {
    await createEntry(t, me.token, id(1), { title: "Broken" });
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
    await t.app.get(JobRunner).drain();
    // Still "exists", but yazl cannot read a directory as a file.
    const stored = join(t.dataDir, "audio", me.me.user.id, id(1), "audio.m4a");
    rmSync(stored);
    mkdirSync(stored);

    // Cut off, before or after the headers depending on how far the zip got.
    const download = fetch(`${t.base}/api/v1/export`, {
      headers: { Authorization: `Bearer ${me.token}`, "X-Client-Version": SERVER_VERSION },
    }).then((res) => res.arrayBuffer());
    await expect(download).rejects.toThrow();
    expect((await t.call("GET", "/healthz")).status).toBe(200);
  });

  it("closes the file it was reading when the client gives up on a download", async () => {
    await createEntry(t, me.token, id(1), { title: "Long" });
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
    await t.app.get(JobRunner).drain();
    // Far larger than what the sockets buffer, so the zip is still reading it.
    const stored = join(t.dataDir, "audio", me.me.user.id, id(1), "audio.m4a");
    writeFileSync(stored, new Uint8Array(40 * 1024 * 1024));
    const openFiles = () => readdirSync("/dev/fd").length;
    const before = openFiles();
    for (let i = 0; i < 5; i++) {
      const abort = new AbortController();
      const res = await fetch(`${t.base}/api/v1/export`, {
        headers: { Authorization: `Bearer ${me.token}`, "X-Client-Version": SERVER_VERSION },
        signal: abort.signal,
      });
      const reader = res.body?.getReader();
      await reader?.read();
      abort.abort();
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(openFiles()).toBeLessThanOrEqual(before + 1);
  });

  it("makes safe, unique file names", () => {
    expect(sanitizeFileName("../../etc/passwd")).toBe("etc passwd");
    expect(sanitizeFileName("Ľubo & Žofia: večer!")).toBe("Ľubo Žofia večer");
    expect(sanitizeFileName(null)).toBe("untitled");
    expect(sanitizeFileName("x".repeat(200))).toHaveLength(60);
    const entry = (entryId: string) =>
      ({
        id: entryId,
        title: "Same",
        pinnedAt: "2026-11-10T08:00:00.000Z",
        pinnedTz: "UTC",
      }) as Parameters<typeof audioFileNames>[0][number];
    expect([...audioFileNames([entry("a"), entry("b")]).values()]).toEqual([
      "audio/2026-11-10_08-00_Same.m4a",
      "audio/2026-11-10_08-00_Same_2.m4a",
    ]);
  });
});

describe("admin status", () => {
  it("reports version, disk and the job queue to admins only", async () => {
    const t = await createTestApp();
    try {
      const admin = await setupAdmin(t);
      const res = await t.call<{
        userCount: number;
        disk: { freeBytes: number; databaseBytes: number };
        jobs: Record<string, unknown>;
      }>("GET", "/api/v1/admin/status", { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.userCount).toBe(1);
      expect(res.body.disk.freeBytes).toBeGreaterThan(0);
      expect(res.body.disk.databaseBytes).toBeGreaterThan(0);
      expect(res.body.jobs).toEqual({ queued: 0, running: 0, failed: 0, oldestQueuedAt: null });

      const member = await addMember(t, admin.token, "anna");
      expect((await t.call("GET", "/api/v1/admin/status", { token: member.token })).status).toBe(
        403,
      );
    } finally {
      await t.close();
    }
  });
});
