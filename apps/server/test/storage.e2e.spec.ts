// A server whose disk fills up: it says so, refuses uploads before the disk is truly full
// (the client keeps the recording and sends it later), and never fails a recording for
// want of room: its audio job waits until there is some.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RESERVE_BYTES } from "../src/common/disk.js";
import { JobRunner } from "../src/jobs/job-runner.js";
import { SERVER_VERSION } from "../src/version.js";
import { adts, flacSilence, sha256 } from "./audio-fixtures.js";
import {
  createEntry,
  createTestApp,
  id,
  mid,
  setupAdmin,
  type EntryBody,
  type Session,
  type TestApp,
} from "./harness.js";

type Me = { server: { storage: string } };
type Status = { disk: { storage: string; freeBytes: number } };

const FIVE = adts(5);
const GB = 1024 ** 3;

describe("a server running out of space", () => {
  let t: TestApp;
  let me: Session;
  beforeEach(async () => {
    t = await createTestApp();
    me = await setupAdmin(t);
    await createEntry(t, me.token, id(1), { title: "Morning" });
  });
  afterEach(() => t.close());

  const upload = () =>
    t.call<EntryBody & { code?: string }>("PUT", `/api/v1/entries/${id(1)}/audio`, {
      token: me.token,
      raw: FIVE,
      headers: {
        "Content-Type": "audio/aac",
        "X-Content-SHA256": sha256(FIVE),
        "X-Duration-Ms": "5000",
      },
    });
  const entry = async () =>
    (
      await t.call<EntryBody>("PUT", `/api/v1/entries/${id(1)}`, {
        token: me.token,
        body: { mutationId: mid() },
      })
    ).body.entry;
  const storage = async () =>
    (await t.call<Me>("GET", "/api/v1/auth/me", { token: me.token })).body.server.storage;

  it("says how full it is: ok, low from nine tenths used, full under the reserve", async () => {
    expect(await storage()).toBe("ok");
    t.disk.freeBytes = 15 * GB;
    expect(await storage()).toBe("low");
    t.disk.freeBytes = RESERVE_BYTES - 1;
    expect(await storage()).toBe("full");
    const status = await t.call<Status>("GET", "/api/v1/admin/status", { token: me.token });
    expect(status.body.disk.storage).toBe("full");
  });

  it("refuses an upload that would break the reserve, before reading it, and takes it once there is room", async () => {
    t.disk.freeBytes = RESERVE_BYTES + 10;
    const refused = await upload();
    expect(refused.status).toBe(507);
    expect(refused.body.code).toBe("storage.full");
    expect((await entry()).audioStatus).toBe("awaiting_upload");

    t.disk.freeBytes = 50 * GB;
    expect((await upload()).status).toBe(200);
  });

  it("refuses an upload that does not say its length, too, once the disk is at its reserve", async () => {
    t.disk.freeBytes = RESERVE_BYTES - 1;
    const res = await fetch(`${t.base}/api/v1/entries/${id(1)}/audio`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${me.token}`,
        "X-Client-Version": SERVER_VERSION,
        "Content-Type": "audio/aac",
        "X-Content-SHA256": sha256(FIVE),
        "X-Duration-Ms": "5000",
      },
      body: new Blob([FIVE]).stream(),
      duplex: "half",
    });
    expect(res.status).toBe(507);
    expect((await entry()).audioStatus).toBe("awaiting_upload");
  });

  it("lets a recording's audio job wait for room, however long, and never fails it", async () => {
    expect((await upload()).status).toBe(200);
    t.disk.freeBytes = RESERVE_BYTES;
    const runner = t.app.get(JobRunner);
    // Far more rounds than a job has attempts: waiting spends none.
    for (let round = 0; round < 6; round++) {
      await runner.drain();
      expect((await entry()).audioStatus).toBe("processing");
      t.clock.advance(11 * 60_000);
    }
    t.disk.freeBytes = 50 * GB;
    await runner.drain();
    expect((await entry()).audioStatus).toBe("ready");
  });

  it("waits for room for what a re-encode makes, not only for a copy of the upload", async () => {
    // A minute of FLAC silence is a few kilobytes; at 64 kbps it is about half a megabyte.
    const silence = flacSilence(60);
    expect(silence.length).toBeLessThan(100_000);
    const res = await t.call<EntryBody>("PUT", `/api/v1/entries/${id(1)}/audio`, {
      token: me.token,
      raw: silence,
      headers: {
        "Content-Type": "audio/flac",
        "X-Content-SHA256": sha256(silence),
        "X-Duration-Ms": "60000",
      },
    });
    expect(res.status).toBe(200);
    t.disk.freeBytes = RESERVE_BYTES + silence.length * 2 + 100_000;
    await t.app.get(JobRunner).drain();
    expect((await entry()).audioStatus).toBe("processing");
    t.disk.freeBytes = 50 * GB;
    t.clock.advance(11 * 60_000);
    await t.app.get(JobRunner).drain();
    expect((await entry()).audioStatus).toBe("ready");
  });
});
