import { describe, expect, it } from "vitest";
import { memoryDriver } from "../../test/sqlite-driver";
import { NetworkError, type SyncEngineDeps, type SyncResponse } from "./engine";
import type { SqlDriver } from "./sql";
import { createSyncEngine } from "./sync-engine";

const ENTRY = {
  id: "e1",
  pinnedAt: "2026-11-10T08:00:00.000Z",
  pinnedTz: "UTC",
  recordedAt: "2026-11-10T08:00:00.000Z",
  recordedTz: "UTC",
};
const SNAPSHOT = {
  ...ENTRY,
  title: null,
  note: null,
  tags: [],
  deletedAt: null,
  audioStatus: "ready",
  version: 1,
};

function engineWith(
  transport: SyncEngineDeps["transport"],
  extra: Partial<SyncEngineDeps> = {},
  driver: () => SqlDriver = memoryDriver,
) {
  const databases = new Map<string, SqlDriver>();
  let n = 0;
  return createSyncEngine({
    transport,
    openStore: (key) => {
      const db = databases.get(key) ?? driver();
      databases.set(key, db);
      return db;
    },
    now: () => "2026-11-11T10:00:00.000Z",
    nextMutationId: () => `m-${++n}`,
    ...extra,
  });
}

describe("onEntryPurged", () => {
  it("is called once the page that purged the entry is committed", async () => {
    let depth = 0;
    const counted = (): SqlDriver => {
      const base = memoryDriver();
      return {
        ...base,
        transaction: (fn) => {
          depth += 1;
          try {
            return base.transaction(fn);
          } finally {
            depth -= 1;
          }
        },
      };
    };
    const page = (since: number, changes: unknown[]): SyncResponse => ({
      status: 200,
      body: { epoch: "ep", changes, nextSince: since, hasMore: false },
    });
    const pages = [
      page(1, [{ kind: "entry.upsert", data: SNAPSHOT }]),
      page(2, [{ kind: "entry.delete", id: "e1" }]),
    ];
    const calls: { id: string; depth: number }[] = [];
    const engine = engineWith(
      { send: () => Promise.resolve(pages.shift() ?? page(2, [])) },
      { onEntryPurged: (id) => calls.push({ id, depth }) },
      counted,
    );
    await engine.apply({ action: "signIn", user: "a" });
    await engine.pull();
    await engine.pull();

    expect(calls).toEqual([{ id: "e1", depth: 0 }]);
    const state = await engine.snapshot();
    expect(state.entries).toEqual([]);
    expect(state.cursor).toEqual({ since: 2, epoch: "ep" });
  });
});

describe("onEntryPurged failing", () => {
  it("does not keep the page's other purged entries from being told", async () => {
    const changes = [
      { kind: "entry.upsert", data: SNAPSHOT },
      { kind: "entry.upsert", data: { ...SNAPSHOT, id: "e2" } },
      { kind: "entry.delete", id: "e1" },
      { kind: "entry.delete", id: "e2" },
    ];
    const told: string[] = [];
    const engine = engineWith(
      {
        send: () =>
          Promise.resolve({
            status: 200,
            body: { epoch: "ep", changes, nextSince: 4, hasMore: false },
          }),
      },
      {
        onEntryPurged: (id) => {
          told.push(id);
          if (id === "e1") throw new Error("the file could not be deleted");
        },
      },
    );
    await engine.apply({ action: "signIn", user: "a" });
    await engine.pull();

    expect(told).toEqual(["e1", "e2"]);
    const state = await engine.snapshot();
    expect(state.entries).toEqual([]);
    expect(state.cursor).toEqual({ since: 4, epoch: "ep" });
  });
});

describe("the transport", () => {
  it("is told the account an operation began with, for every request of it", async () => {
    const accounts: string[] = [];
    const engine = engineWith({
      send: (request, account) => {
        accounts.push(account);
        if (request.method === "PUT")
          return Promise.resolve({ status: 200, body: { entry: SNAPSHOT } });
        return Promise.resolve({
          status: 200,
          body: { epoch: "ep", changes: [], nextSince: 0, hasMore: false },
        });
      },
    });
    await engine.apply({ action: "signIn", user: "a" });
    await engine.apply({ action: "createEntry", entry: ENTRY });
    await engine.sync();
    expect(accounts).toEqual(["a", "a"]);
  });

  it("throwing a NetworkError leaves the item pending, marked sent, and ends the cycle", async () => {
    // What a transport does when the account the request belongs to is no longer signed in.
    const sent: string[] = [];
    const engine = engineWith({
      send: (request) => {
        sent.push(request.method);
        return Promise.reject(new NetworkError("not signed in as this account"));
      },
    });
    await engine.apply({ action: "signIn", user: "a" });
    await engine.apply({ action: "createEntry", entry: ENTRY });
    await engine.sync();
    expect(sent).toEqual(["PUT"]);
    const state = await engine.snapshot();
    expect(state.outbox).toMatchObject([{ entryId: "e1", sent: true }]);
    expect(state.outbox[0]?.parked).toBeUndefined();
  });
});
