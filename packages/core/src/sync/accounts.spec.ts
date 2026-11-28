// Signing out and in as somebody else while a sync's request is out: the answer is not
// written into the account signed in now, and the account that asked sends it again later.
import { describe, expect, it } from "vitest";
import { memoryDriver } from "../../test/sqlite-driver";
import type { SyncRequest, SyncResponse } from "./engine";
import { createSyncEngine } from "./sync-engine";

const entry = {
  id: "e1",
  pinnedAt: "2026-11-10T08:00:00.000Z",
  pinnedTz: "UTC",
  recordedAt: "2026-11-10T08:00:00.000Z",
  recordedTz: "UTC",
};

describe("switching accounts during a sync", () => {
  it("keeps the answer out of the account signed in now and stops the cycle", async () => {
    const databases = new Map<string, ReturnType<typeof memoryDriver>>();
    let switchNow: (() => Promise<void>) | undefined;
    const sent: [SyncRequest, string][] = [];
    const engine = createSyncEngine({
      openStore: (key) => {
        const existing = databases.get(key) ?? memoryDriver();
        databases.set(key, existing);
        return existing;
      },
      now: () => "2026-11-11T10:00:00.000Z",
      nextMutationId: (() => {
        let n = 0;
        return () => `m-${++n}`;
      })(),
      transport: {
        async send(request: SyncRequest, account: string): Promise<SyncResponse> {
          sent.push([request, account]);
          // While the first request is out, A signs out and B signs in.
          await switchNow?.();
          switchNow = undefined;
          return {
            status: 200,
            body: {
              entry: {
                ...entry,
                title: "A's",
                note: null,
                tags: [],
                deletedAt: null,
                audioStatus: "awaiting_upload",
                version: 1,
              },
            },
          };
        },
      },
    });
    await engine.apply({ action: "signIn", user: "a" });
    await engine.apply({ action: "createEntry", entry });
    switchNow = () => engine.apply({ action: "signIn", user: "b" });
    await engine.push();

    expect(sent.map(([request, account]) => [request.method, account])).toEqual([["PUT", "a"]]);
    const b = await engine.snapshot();
    expect(b.entries).toEqual([]);
    expect(b.outbox).toEqual([]);
    await engine.apply({ action: "signIn", user: "a" });
    const a = await engine.snapshot();
    expect(a.entries.map((e) => e.version)).toEqual([0]);
    expect(a.outbox).toMatchObject([{ entryId: "e1", sent: true }]);
  });
});
