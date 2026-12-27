// The TypeScript sync engine against the real server, over real HTTP.
// The conformance vectors script the server; this test is where a vector and the server
// disagreeing would show up. Two engines stand for two devices of one user.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createSyncEngine,
  NetworkError,
  type LocalState,
  type SqlDriver,
  type SyncEngine,
  type SyncRequest,
  type SyncResponse,
} from "@repo/core";
import { memoryDriver } from "../../core/test/sqlite-driver.js";
import { runCommand } from "../../../apps/server/src/cli/commands.js";
import { JobRunner } from "../../../apps/server/src/jobs/job-runner.js";
import { SERVER_VERSION } from "../../../apps/server/src/version.js";
import { adts, sha256 } from "../../../apps/server/test/audio-fixtures.js";
import {
  ADMIN,
  createTestApp,
  login,
  setupAdmin,
  type TestApp,
} from "../../../apps/server/test/harness.js";

/** One device: an engine, its token, its local audio files, and switches to break its network. */
class Device {
  token: string;
  online = true;
  /** When set, the next request reaches the server but its response is lost. */
  loseNextResponse = false;
  readonly files = new Map<string, Uint8Array>();
  readonly sent: string[] = [];
  readonly engine: SyncEngine;

  constructor(
    /** The server this device talks to. Reassigned when a test "restores" the server. */
    public t: TestApp,
    token: string,
    readonly userId: string,
  ) {
    this.token = token;
    const stores = new Map<string, SqlDriver>();
    this.engine = createSyncEngine({
      transport: { send: (request) => this.send(request) },
      openStore: (key) => {
        const store = stores.get(key) ?? memoryDriver();
        stores.set(key, store);
        return store;
      },
      nextMutationId: () => randomUUID(),
      now: () => this.t.clock.iso(),
    });
  }

  async start(): Promise<void> {
    const empty: LocalState = {
      user: this.userId,
      auth: "signedIn",
      cursor: { since: 0, epoch: null },
      entries: [],
      tags: [],
      outbox: [],
      audio: [],
    };
    await this.engine.load(empty);
  }

  private async send(request: SyncRequest): Promise<SyncResponse> {
    if (!this.online) throw new NetworkError();
    this.sent.push(`${request.method} ${request.path}`);
    const url = new URL(this.t.base + request.path);
    for (const [k, v] of Object.entries(request.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = {
      "X-Client-Version": SERVER_VERSION,
      Authorization: `Bearer ${this.token}`,
      ...request.headers,
    };
    let body: string | Uint8Array | undefined;
    if (request.file !== undefined) body = this.files.get(request.file.entryId);
    else if (request.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(request.body);
    }
    const res = await fetch(url, { method: request.method, headers, body: body as never });
    const text = await res.text();
    if (this.loseNextResponse) {
      this.loseNextResponse = false;
      throw new NetworkError("response lost");
    }
    return { status: res.status, body: text === "" ? undefined : JSON.parse(text) };
  }

  async entry(id: string) {
    const state = await this.engine.snapshot();
    return state.entries.find((e) => e.id === id);
  }
}

const E1 = "0190a1b2-0000-7000-8000-0000000000e1";
const NEW = {
  pinnedAt: "2026-11-10T08:00:00.000Z",
  pinnedTz: "Europe/Bratislava",
  recordedAt: "2026-11-10T08:00:00.000Z",
  recordedTz: "Europe/Bratislava",
};

describe("two devices and the real server", () => {
  let t: TestApp;
  let phone: Device;
  let mac: Device;

  beforeEach(async () => {
    t = await createTestApp();
    const first = await setupAdmin(t, "Phone");
    const second = await login(t, ADMIN.username, ADMIN.password, "Mac");
    phone = new Device(t, first.token, first.me.user.id);
    mac = new Device(t, second.token, second.me.user.id);
    await phone.start();
    await mac.start();
  });
  afterEach(() => t.close());

  const convert = () => t.app.get(JobRunner).drain();

  it("carries the order of an entry's tags, and keeps a tag added elsewhere meanwhile", async () => {
    const tags = async (device: Device) => (await device.entry(E1))?.tags;
    await phone.engine.apply({
      action: "createEntry",
      entry: { id: E1, ...NEW, tags: ["walk", "family", "bus"] },
    });
    await phone.engine.sync();
    await mac.engine.sync();
    expect(await tags(mac)).toEqual(["walk", "family", "bus"]);

    phone.online = false;
    await phone.engine.apply({
      action: "editEntry",
      id: E1,
      tagsOrder: ["bus", "walk", "family"],
    });
    await mac.engine.apply({
      action: "editEntry",
      id: E1,
      tagsAdd: ["work"],
      tagsRemove: ["walk"],
    });
    await mac.engine.sync();
    phone.online = true;
    await phone.engine.sync();
    await mac.engine.sync();
    expect(await tags(phone)).toEqual(["bus", "family", "work"]);
    expect(await tags(mac)).toEqual(["bus", "family", "work"]);
  });

  it("shows here the order just sent when a tag is taken off and put back", async () => {
    await phone.engine.apply({
      action: "createEntry",
      entry: { id: E1, ...NEW, tags: ["a", "b"] },
    });
    await phone.engine.sync();
    await phone.engine.apply({ action: "editEntry", id: E1, tagsRemove: ["a"] });
    await phone.engine.apply({ action: "editEntry", id: E1, tagsAdd: ["a"] });
    await phone.engine.sync();
    expect((await phone.entry(E1))?.tags).toEqual(["b", "a"]);
  });

  it("carries a recording from one device to the other, with its converted audio", async () => {
    const bytes = adts(2);
    phone.files.set(E1, bytes);
    await phone.engine.apply({
      action: "createEntry",
      entry: { id: E1, ...NEW, title: "Morning", tags: ["Walk"] },
    });
    await phone.engine.apply({
      action: "audioRecorded",
      entryId: E1,
      sha256: sha256(bytes),
      durationMs: 2000,
    });
    await phone.engine.sync();

    expect(phone.sent).toEqual([
      `PUT /api/v1/entries/${E1}`,
      "GET /api/v1/sync/changes",
      `PUT /api/v1/entries/${E1}/audio`,
    ]);
    expect(await phone.entry(E1)).toMatchObject({
      version: 2,
      audioStatus: "processing",
      tags: ["walk"],
    });
    expect((await phone.engine.snapshot()).audio).toEqual([
      { entryId: E1, sha256: sha256(bytes), durationMs: 2000, state: "uploaded" },
    ]);

    await convert();
    await mac.engine.sync();
    expect(await mac.entry(E1)).toMatchObject({
      title: "Morning",
      tags: ["walk"],
      audioStatus: "ready",
      version: 3,
    });
    expect((await mac.engine.snapshot()).tags).toEqual([
      { name: "walk", displayName: "Walk", color: null },
    ]);

    await phone.engine.sync();
    expect(await phone.entry(E1)).toMatchObject({ audioStatus: "ready", version: 3 });
    expect((await phone.engine.snapshot()).outbox).toEqual([]);
  });

  it("merges offline edits from both devices: last write wins per field, tags from both stay", async () => {
    await phone.engine.apply({ action: "createEntry", entry: { id: E1, ...NEW, title: "Start" } });
    await phone.engine.sync();
    await mac.engine.sync();

    phone.online = false;
    mac.online = false;
    await phone.engine.apply({
      action: "editEntry",
      id: E1,
      fields: { title: "From the phone" },
      tagsAdd: ["family"],
    });
    await mac.engine.apply({
      action: "editEntry",
      id: E1,
      fields: { note: "From the Mac" },
      tagsAdd: ["work"],
    });
    await phone.engine.sync(); // offline: nothing sent, nothing lost
    expect((await phone.engine.snapshot()).outbox).toHaveLength(1);

    phone.online = true;
    mac.online = true;
    await phone.engine.sync();
    await mac.engine.sync();
    await phone.engine.sync();
    for (const device of [phone, mac]) {
      expect(await device.entry(E1)).toMatchObject({
        title: "From the phone",
        note: "From the Mac",
        tags: ["family", "work"],
      });
      expect((await device.engine.snapshot()).outbox).toEqual([]);
    }
    expect((await phone.entry(E1))?.version).toBe((await mac.entry(E1))?.version);
  });

  it("retries a change whose response was lost without applying it twice or losing a later edit", async () => {
    await phone.engine.apply({ action: "createEntry", entry: { id: E1, ...NEW } });
    await phone.engine.sync();

    await phone.engine.apply({
      action: "editEntry",
      id: E1,
      fields: { title: "First" },
      tagsAdd: ["once"],
    });
    phone.loseNextResponse = true;
    await phone.engine.push(); // the server applied it; the phone does not know
    await phone.engine.apply({
      action: "editEntry",
      id: E1,
      fields: { title: "Second" },
      tagsRemove: ["once"],
    });
    expect((await phone.engine.snapshot()).outbox.map((i) => i.sent)).toEqual([true, false]);

    await phone.engine.sync();
    await mac.engine.sync();
    expect(await mac.entry(E1)).toMatchObject({ title: "Second", tags: [] });
    // create, first edit, second edit: three versions, not four.
    expect((await mac.entry(E1))?.version).toBe(3);
  });

  it("moves an entry to the trash and back across devices", async () => {
    await phone.engine.apply({ action: "createEntry", entry: { id: E1, ...NEW, title: "T" } });
    await phone.engine.sync();
    await mac.engine.sync();

    await phone.engine.apply({ action: "deleteEntry", id: E1 });
    await phone.engine.sync();
    await mac.engine.sync();
    expect((await mac.entry(E1))?.deletedAt).not.toBeNull();

    // An edit made on the Mac before it learned of the delete would be refused; here it knows, and restores.
    await mac.engine.apply({ action: "restoreEntry", id: E1 });
    await mac.engine.sync();
    await phone.engine.sync();
    expect(await phone.entry(E1)).toMatchObject({ deletedAt: null, title: "T" });
  });

  it("drops an edit to an entry another device trashed, keeping the entry until the pull", async () => {
    await phone.engine.apply({ action: "createEntry", entry: { id: E1, ...NEW } });
    await phone.engine.sync();
    await mac.engine.sync();
    await phone.engine.apply({ action: "deleteEntry", id: E1 });
    await phone.engine.sync();

    await mac.engine.apply({ action: "editEntry", id: E1, fields: { note: "too late" } });
    await mac.engine.sync();
    const state = await mac.engine.snapshot();
    expect(state.outbox).toEqual([]);
    expect(state.entries.map((e) => e.id)).toEqual([E1]);
    expect((await mac.entry(E1))?.deletedAt).not.toBeNull();
  });

  it("keeps unsynced work when a device is revoked, and sends it after signing in again", async () => {
    await phone.engine.apply({ action: "createEntry", entry: { id: E1, ...NEW } });
    await phone.engine.sync();

    const devices = await t.call<{ devices: { id: string; current: boolean }[] }>(
      "GET",
      "/api/v1/devices",
      { token: mac.token },
    );
    const phoneId = devices.body.devices.find((d) => !d.current)?.id ?? "";
    await t.call("DELETE", `/api/v1/devices/${phoneId}`, { token: mac.token });

    await phone.engine.apply({
      action: "editEntry",
      id: E1,
      fields: { title: "Written while signed out" },
    });
    await phone.engine.sync();
    expect((await phone.engine.snapshot()).auth).toBe("signedOut");
    expect((await phone.engine.snapshot()).outbox).toHaveLength(1);

    phone.token = (await login(t, ADMIN.username, ADMIN.password, "Phone again")).token;
    await phone.engine.apply({ action: "signIn", user: phone.userId });
    await phone.engine.sync();
    await mac.engine.sync();
    expect(await mac.entry(E1)).toMatchObject({ title: "Written while signed out" });
  });

  it("resyncs after the operator resets the epoch, without duplicates or loss", async () => {
    await phone.engine.apply({ action: "createEntry", entry: { id: E1, ...NEW, title: "Kept" } });
    await phone.engine.sync();
    await mac.engine.sync();
    await mac.engine.apply({
      action: "editEntry",
      id: E1,
      fields: { note: "unsent when the epoch changed" },
    });

    await runCommand(["reset-sync-epoch"], t.dataDir, () => undefined);
    await mac.engine.sync();
    await phone.engine.sync();
    for (const device of [phone, mac]) {
      const state = await device.engine.snapshot();
      expect(state.entries).toHaveLength(1);
      expect(state.outbox).toEqual([]);
      expect(await device.entry(E1)).toMatchObject({
        title: "Kept",
        note: "unsent when the epoch changed",
      });
    }
  });

  it("re-pushes entries and audio to a server restored from an older backup", async () => {
    const bytes = adts(1);
    phone.files.set(E1, bytes);
    await phone.engine.apply({
      action: "createEntry",
      entry: { id: E1, ...NEW, title: "Recorded after the backup", tags: ["Trip"] },
    });
    await phone.engine.apply({
      action: "audioRecorded",
      entryId: E1,
      sha256: sha256(bytes),
      durationMs: 1000,
    });
    await phone.engine.sync();
    await convert();
    await phone.engine.sync();

    // "Restore": a brand-new server that never saw the entry, with the same account.
    // The phone keeps its local data; only the server behind it and its token change.
    await t.close();
    t = await createTestApp();
    const again = await setupAdmin(t, "Phone");
    phone.t = t;
    phone.token = again.token;

    await phone.engine.sync(); // resync: pull from zero, queue the re-push
    await phone.engine.sync(); // push the entry, then its audio
    await convert();
    await phone.engine.sync();

    expect(await phone.entry(E1)).toMatchObject({
      title: "Recorded after the backup",
      tags: ["trip"],
      audioStatus: "ready",
    });
    const fresh = new Device(t, again.token, again.me.user.id);
    await fresh.start();
    await fresh.engine.sync();
    expect(await fresh.entry(E1)).toMatchObject({
      title: "Recorded after the backup",
      audioStatus: "ready",
    });
    expect((await fresh.engine.snapshot()).tags).toEqual([
      { name: "trip", displayName: "Trip", color: null },
    ]);
  });
});
