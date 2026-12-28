import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JobRunner } from "../src/jobs/job-runner.js";
import { adts, asAdts, flacSilence, hifiAdts, sha256, truncate, wav } from "./audio-fixtures.js";
import {
  addMember,
  createEntry,
  createTestApp,
  id,
  mid,
  pull,
  setupAdmin,
  type EntryBody,
  type Session,
  type TestApp,
} from "./harness.js";
import { SERVER_VERSION } from "../src/version.js";

type Err = { code: string; details?: Record<string, unknown> };

const FIVE = adts(5);

describe("audio", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
    await createEntry(t, me.token, id(1), { title: "Morning" });
  });
  afterEach(() => t.close());

  const upload = (
    entryId: string,
    bytes: Uint8Array,
    options: { durationMs?: number; sha?: string; token?: string } = {},
  ) =>
    t.call<EntryBody & Err>("PUT", `/api/v1/entries/${entryId}/audio`, {
      token: options.token ?? me.token,
      raw: bytes,
      headers: {
        "Content-Type": "audio/aac",
        "X-Content-SHA256": options.sha ?? sha256(bytes),
        "X-Duration-Ms": String(options.durationMs ?? 5000),
      },
    });
  const runJobs = () => t.app.get(JobRunner).drain();
  const entry = async (entryId: string) =>
    (
      await t.call<EntryBody>("PUT", `/api/v1/entries/${entryId}`, {
        token: me.token,
        body: { mutationId: mid() },
      })
    ).body.entry;
  /** In-flight upload files. The folder only exists once an upload has been streamed. */
  const partFiles = (): string[] => {
    const dir = join(t.dataDir, "uploads");
    return existsSync(dir) ? readdirSync(dir) : [];
  };
  const filesOf = (entryId: string): string[] => {
    const dir = join(t.dataDir, "audio", me.me.user.id, entryId);
    return existsSync(dir) ? readdirSync(dir).sort() : [];
  };

  it("turns an ADTS upload into a stored .m4a with duration, loudness, size and hash", async () => {
    const res = await upload(id(1), FIVE);
    expect(res.status).toBe(200);
    expect(res.body.entry).toMatchObject({ audioStatus: "processing", version: 2 });

    await runJobs();
    const ready = await entry(id(1));
    expect(ready.audioStatus).toBe("ready");
    expect(ready.audioDurationMs).toBeGreaterThan(4950);
    expect(ready.audioDurationMs).toBeLessThan(5100);
    expect(ready.audioLoudnessLufs).toBeGreaterThan(-40);
    expect(ready.audioLoudnessLufs).toBeLessThan(0);
    expect(ready.audioSize).toBeGreaterThan(10_000);
    expect(ready.audioSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(ready.version).toBe(3);
    // The upload is removed only after the result is recorded; only the stored file remains.
    expect(filesOf(id(1))).toEqual(["audio.m4a"]);
    expect(partFiles()).toEqual([]);

    const log = await pull(t, me.token, { since: 0 });
    expect(log.body.changes.at(-1)).toMatchObject({
      kind: "entry.upsert",
      data: { audioStatus: "ready" },
    });
  });

  it("stores the Hi-Fi quality as it was recorded, without encoding it again", async () => {
    const recorded = hifiAdts(5);
    expect((recorded.length * 8) / 5000).toBeGreaterThan(170);
    await upload(id(1), recorded);
    await runJobs();
    expect((await entry(id(1))).audioStatus).toBe("ready");
    const stored = readFileSync(join(t.dataDir, "audio", me.me.user.id, id(1), "audio.m4a"));
    expect(sha256(asAdts(new Uint8Array(stored)))).toBe(sha256(recorded));
  });

  it("serves the stored audio, whole and by byte range, and verifies against the reported hash", async () => {
    await upload(id(1), FIVE);
    await runJobs();
    const ready = await entry(id(1));

    const whole = await fetch(`${t.base}/api/v1/entries/${id(1)}/audio`, {
      headers: { Authorization: `Bearer ${me.token}`, "X-Client-Version": SERVER_VERSION },
    });
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("audio/mp4");
    expect(whole.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    const bytes = new Uint8Array(await whole.arrayBuffer());
    expect(bytes.length).toBe(ready.audioSize);
    expect(sha256(bytes)).toBe(ready.audioSha256);

    const range = await fetch(`${t.base}/api/v1/entries/${id(1)}/audio`, {
      headers: {
        Authorization: `Bearer ${me.token}`,
        "X-Client-Version": SERVER_VERSION,
        Range: "bytes=100-199",
      },
    });
    expect(range.status).toBe(206);
    expect(new Uint8Array(await range.arrayBuffer())).toEqual(bytes.slice(100, 200));
  });

  it("refuses a download until the audio is ready", async () => {
    const before = await t.call<Err>("GET", `/api/v1/entries/${id(1)}/audio`, { token: me.token });
    expect(before.status).toBe(409);
    expect(before.body).toMatchObject({
      code: "audio.not_ready",
      details: { audioStatus: "awaiting_upload" },
    });
  });

  it("rejects a body that does not match its checksum and records nothing", async () => {
    const res = await upload(id(1), FIVE, { sha: "0".repeat(64) });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("audio.hash_mismatch");
    expect((await entry(id(1))).audioStatus).toBe("awaiting_upload");
    expect(partFiles()).toEqual([]);
  });

  it("is idempotent for the same content and refuses different content", async () => {
    await upload(id(1), FIVE);
    const again = await upload(id(1), FIVE);
    expect(again.status).toBe(200);
    expect(again.body.entry.version).toBe(2);

    const other = await upload(id(1), adts(3, 880), { durationMs: 3000 });
    expect(other.status).toBe(409);
    expect(other.body.code).toBe("audio.exists");
    // The refused upload left nothing behind, and the accepted one still converts.
    expect(filesOf(id(1))).toEqual([`upload-${sha256(FIVE)}.aac`]);
    await runJobs();
    expect((await entry(id(1))).audioStatus).toBe("ready");
  });

  it("keeps what a crash left: a file cut mid-frame becomes clean audio of the surviving length", async () => {
    const cut = truncate(FIVE, 0.6);
    await upload(id(1), cut, { durationMs: 3000 });
    await runJobs();
    const ready = await entry(id(1));
    expect(ready.audioStatus).toBe("ready");
    expect(ready.audioDurationMs).toBeGreaterThan(2800);
    expect(ready.audioDurationMs).toBeLessThan(3200);
  });

  it("keeps what a crash left inside a frame's header, which ffmpeg complains about", async () => {
    // Each ADTS header says how long its frame is, in 13 bits.
    const view = new DataView(FIVE.buffer, FIVE.byteOffset, FIVE.byteLength);
    let frame = 0;
    while (frame < FIVE.length * 0.6) frame += (view.getUint32(frame + 3) >>> 13) & 0x1fff;
    await upload(id(1), FIVE.slice(0, frame + 3), { durationMs: 3000 });
    await runJobs();
    const ready = await entry(id(1));
    expect(ready.audioStatus).toBe("ready");
    expect(ready.audioDurationMs).toBeGreaterThan(2800);
    expect(ready.audioDurationMs).toBeLessThan(3200);
  });

  it("re-encodes other formats to the standard one", async () => {
    await upload(id(1), wav(2), { durationMs: 2000 });
    await runJobs();
    const ready = await entry(id(1));
    expect(ready.audioStatus).toBe("ready");
    expect(ready.audioDurationMs).toBeGreaterThan(1950);
    expect(ready.audioDurationMs).toBeLessThan(2100);
  });

  it("marks audio it cannot read as failed, and accepts a new upload afterwards", async () => {
    const junk = new TextEncoder().encode("this is not audio at all ".repeat(200));
    await upload(id(1), junk, { durationMs: 1000 });
    await runJobs();
    const failed = await entry(id(1));
    expect(failed.audioStatus).toBe("failed");

    // Any upload is accepted after a failure, including different content.
    const retry = await upload(id(1), FIVE);
    expect(retry.status).toBe(200);
    expect(retry.body.entry.audioStatus).toBe("processing");
    await runJobs();
    expect((await entry(id(1))).audioStatus).toBe("ready");
  });

  it("refuses a manifest that points at another file, and reads nothing through it", async () => {
    // Another entry's stored audio: what a manifest sent as "audio" would be after.
    await upload(id(1), FIVE);
    await runJobs();
    const victim = join(t.dataDir, "audio", me.me.user.id, id(1), filesOf(id(1))[0] ?? "");
    expect(existsSync(victim)).toBe(true);

    await createEntry(t, me.token, id(2), { title: "Not audio" });
    const manifest = new TextEncoder().encode(
      `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" ` +
        `mediaPresentationDuration="PT5S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">` +
        `<Period><AdaptationSet mimeType="audio/mp4"><Representation id="a" bandwidth="64000" codecs="mp4a.40.2">` +
        `<BaseURL>file:${victim}</BaseURL></Representation></AdaptationSet></Period></MPD>`,
    );
    await upload(id(2), manifest, { durationMs: 5000 });
    await runJobs();
    expect((await entry(id(2))).audioStatus).toBe("failed");
    expect(filesOf(id(2)).filter((name) => name.endsWith(".m4a"))).toEqual([]);
  });

  it("keeps a recording even when it is much shorter than the device meant it to be", async () => {
    // A recording recovered after a crash: the device reports the intended minute, the
    // file holds five seconds. What decodes is kept; the difference is only logged.
    await upload(id(1), FIVE, { durationMs: 60_000 });
    await runJobs();
    const ready = await entry(id(1));
    expect(ready.audioStatus).toBe("ready");
    expect(ready.audioDurationMs).toBeLessThan(5100);
    expect(filesOf(id(1))).toEqual(["audio.m4a"]);
  });

  it("leaves no extra copy when the same content is uploaded again after it is ready", async () => {
    await upload(id(1), FIVE);
    await runJobs();
    // A slow retry of the first upload arrives after the conversion finished: the early
    // check answers 200 without storing anything.
    const again = await upload(id(1), FIVE);
    expect(again.status).toBe(200);
    expect(filesOf(id(1))).toEqual(["audio.m4a"]);
  });

  it("refuses a body sent with a content type the body parsers would swallow", async () => {
    const res = await t.call<Err>("PUT", `/api/v1/entries/${id(1)}/audio`, {
      token: me.token,
      raw: FIVE,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Content-SHA256": sha256(FIVE),
        "X-Duration-Ms": "5000",
      },
    });
    expect(res.status).toBe(415);
    expect(res.body.code).toBe("audio.unsupported_type");
    expect((await entry(id(1))).audioStatus).toBe("awaiting_upload");
  });

  it("accepts audio for an entry in the trash (never lose a recording)", async () => {
    await t.call("DELETE", `/api/v1/entries/${id(1)}`, {
      token: me.token,
      query: { mutationId: mid() },
    });
    expect((await upload(id(1), FIVE)).status).toBe(200);
  });

  it("enforces the size limit before and while reading", async () => {
    await t.close();
    t = await createTestApp({ maxUploadMb: 1 });
    me = await setupAdmin(t);
    await createEntry(t, me.token, id(1));
    const big = new Uint8Array(1024 * 1024 + 10);
    const res = await upload(id(1), big);
    expect(res.status).toBe(413);
    expect(res.body.code).toBe("audio.too_large");
    expect(partFiles()).toEqual([]);
  });

  describe("over the longest recording allowed", () => {
    // Three seconds here (eight hours on a real server); a device's own measure may be off
    // by the tolerance, two seconds at this length.
    beforeEach(async () => {
      await t.close();
      t = await createTestApp({ maxRecordingSeconds: 3 });
      me = await setupAdmin(t);
      await createEntry(t, me.token, id(1));
    });

    it("refuses a recording the device says is much longer, before reading it", async () => {
      // A tenth over is let through: a recovered recording's length is an estimate.
      const res = await upload(id(1), FIVE, { durationMs: 3301 });
      expect(res.status).toBe(413);
      expect(res.body.code).toBe("audio.too_long");
      expect(partFiles()).toEqual([]);
      expect((await entry(id(1))).audioStatus).toBe("awaiting_upload");
    });

    it("measures the audio itself and refuses a longer one that claimed less, on either path", async () => {
      await createEntry(t, me.token, id(2));
      await upload(id(1), adts(8), { durationMs: 3000 });
      await upload(id(2), flacSilence(8), { durationMs: 3000 });
      await runJobs();
      expect((await entry(id(1))).audioStatus).toBe("failed");
      expect((await entry(id(2))).audioStatus).toBe("failed");
      expect(filesOf(id(1)).filter((name) => name.endsWith(".m4a"))).toEqual([]);
    });

    it("keeps a recording at the limit, within the device's tolerance", async () => {
      await upload(id(1), adts(4), { durationMs: 3000 });
      await runJobs();
      const ready = await entry(id(1));
      expect(ready.audioStatus).toBe("ready");
      expect(ready.audioDurationMs).toBeGreaterThan(3900);
    });

    it("tells the apps the limit", async () => {
      const res = await t.call<{ limits: { maxRecordingSeconds: number } }>(
        "GET",
        "/api/v1/auth/me",
        { token: me.token },
      );
      expect(res.body.limits.maxRecordingSeconds).toBe(3);
    });
  });

  it("requires the headers, and hides other users' entries", async () => {
    const noHeaders = await t.call<Err>("PUT", `/api/v1/entries/${id(1)}/audio`, {
      token: me.token,
      raw: FIVE,
      headers: { "Content-Type": "audio/aac" },
    });
    expect(noHeaders.status).toBe(400);

    const other = await addMember(t, me.token, "anna");
    expect((await upload(id(1), FIVE, { token: other.token })).status).toBe(404);
    expect(
      (await t.call("GET", `/api/v1/entries/${id(1)}/audio`, { token: other.token })).status,
    ).toBe(404);
    expect((await upload(id(7), FIVE)).status).toBe(404);
  });

  it("retries a job that was running when the server stopped", async () => {
    await upload(id(1), FIVE);
    // Simulate a crash mid-job: claim it, then restart on the same data directory.
    const dataDir = t.dataDir;
    const { JobsRepo } = await import("../src/jobs/jobs.repo.js");
    expect(t.app.get(JobsRepo).claim(t.clock.iso())?.status).toBe("running");
    await t.app.close();

    const { createApp } = await import("../src/app.js");
    const { loadConfig } = await import("../src/config/config.js");
    const restarted = await createApp(
      { ...loadConfig({}), dataDir, logLevel: "warn" },
      { clock: t.clock, autoRunJobs: false },
    );
    await restarted.init();
    expect(restarted.get(JobsRepo).stats()).toMatchObject({ queued: 1, running: 0 });
    await restarted.get(JobRunner).drain();
    expect(restarted.get(JobsRepo).stats()).toMatchObject({ queued: 0, running: 0, failed: 0 });
    await restarted.close();
    // afterEach closes `t` again; make that a no-op on the already-closed app.
    t.close = async () => undefined;
  });
});
