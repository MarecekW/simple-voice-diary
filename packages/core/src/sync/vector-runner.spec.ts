import { describe, expect, it } from "vitest";
import { NetworkError, type SyncRequest } from "./engine";
import type { LocalState } from "./vector";
import { ScriptedServer, checkExpect, checkRequests } from "./vector-runner";

const put = (path: string, body?: unknown): SyncRequest => ({ method: "PUT", path, body });

describe("ScriptedServer", () => {
  it("uses rules for the same request line in order, each once", async () => {
    const server = new ScriptedServer([
      { on: "PUT /api/v1/entries/e1", reply: { status: 200, body: 1 } },
      { on: "PUT /api/v1/entries/e1", reply: { status: 200, body: 2 } },
    ]);
    expect((await server.send(put("/api/v1/entries/e1"))).body).toBe(1);
    expect((await server.send(put("/api/v1/entries/e1"))).body).toBe(2);
    expect(server.unusedRules()).toEqual([]);
  });

  it("fails a request that has no rule and reports it", async () => {
    const server = new ScriptedServer([]);
    await expect(server.send(put("/api/v1/entries/e9"))).rejects.toBeInstanceOf(NetworkError);
    expect(server.problems).toEqual(["unexpected request: PUT /api/v1/entries/e9"]);
  });

  it("throws a network error for a `fail` rule and reports rules never requested", async () => {
    const server = new ScriptedServer([
      { on: "PUT /api/v1/entries/e1", fail: "network", serverApplied: true },
      { on: "GET /api/v1/sync/changes", reply: { status: 200 } },
    ]);
    await expect(server.send(put("/api/v1/entries/e1"))).rejects.toBeInstanceOf(NetworkError);
    expect(server.unusedRules()).toEqual(["GET /api/v1/sync/changes"]);
  });
});

describe("checkRequests", () => {
  const a = put("/api/v1/entries/e1", { mutationId: "m-1", tagsRemove: ["b", "a"] });
  const audio: SyncRequest = {
    method: "PUT",
    path: "/api/v1/entries/e1/audio",
    headers: { "content-type": "audio/aac", "x-content-sha256": "aa" },
  };

  it("accepts any order, takes the tags to remove as a set, and header names case-insensitively", () => {
    const expected = [
      { request: "PUT /api/v1/entries/e1/audio", headers: { "X-Content-SHA256": "aa" } },
      { request: "PUT /api/v1/entries/e1", body: { mutationId: "m-1", tagsRemove: ["a", "b"] } },
    ];
    expect(checkRequests([a, audio], expected)).toEqual([]);
  });

  it("enforces `before` pairs", () => {
    const expected = [
      { request: "PUT /api/v1/entries/e1", body: { mutationId: "m-1", tagsRemove: ["a", "b"] } },
      { request: "PUT /api/v1/entries/e1/audio" },
    ];
    expect(checkRequests([a, audio], expected, [[0, 1]])).toEqual([]);
    expect(checkRequests([audio, a], expected, [[0, 1]])).toEqual([
      "order: request 0 must be sent before request 1",
    ]);
  });

  it("reports missing, extra and different requests", () => {
    const problems = checkRequests(
      [put("/api/v1/entries/e1", { mutationId: "m-2" })],
      [{ request: "PUT /api/v1/entries/e1", body: { mutationId: "m-1" } }],
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("request not sent");
    expect(problems[1]).toContain("request not expected");
  });

  it("matches by backtracking when a looser expectation could take a stricter one's request", () => {
    const one: SyncRequest = {
      method: "PUT",
      path: "/api/v1/entries/e1/audio",
      headers: { "x-a": "1" },
    };
    const two: SyncRequest = {
      method: "PUT",
      path: "/api/v1/entries/e1/audio",
      headers: { "x-a": "2" },
    };
    const expected = [
      { request: "PUT /api/v1/entries/e1/audio" },
      { request: "PUT /api/v1/entries/e1/audio", headers: { "X-A": "1" } },
    ];
    expect(checkRequests([one, two], expected)).toEqual([]);
  });

  it("treats a missing expected body as 'no JSON body'", () => {
    expect(checkRequests([a], [{ request: "PUT /api/v1/entries/e1" }])).toHaveLength(2);
  });
});

describe("checkExpect", () => {
  const state: LocalState = {
    user: "u1",
    auth: "signedIn",
    cursor: { since: 3, epoch: "ep-1" },
    entries: [
      {
        id: "e1",
        pinnedAt: "2026-11-10T08:00:00.000Z",
        pinnedTz: "Europe/Bratislava",
        recordedAt: "2026-11-10T08:00:00.000Z",
        recordedTz: "Europe/Bratislava",
        title: "T",
        note: null,
        tags: ["b", "a"],
        deletedAt: null,
        audioStatus: "ready",
        version: 3,
      },
    ],
    tags: [],
    outbox: [
      { mutationId: "m-1", op: "put", entryId: "e1", fields: {}, tagsAdd: ["x"], sent: false },
    ],
    audio: [],
  };

  it("checks only the listed parts and fields", () => {
    expect(checkExpect(state, { entries: [{ id: "e1", tags: ["b", "a"] }] })).toEqual([]);
    expect(checkExpect(state, { entries: [{ id: "e1", tags: ["a", "b"] }] })).toHaveLength(1);
    expect(checkExpect(state, { cursor: { since: 3, epoch: "ep-1" }, auth: "signedIn" })).toEqual(
      [],
    );
  });

  it("requires the exact set of entry ids", () => {
    expect(checkExpect(state, { entries: [] })[0]).toContain("expected ids []");
  });

  it("reports a field mismatch with both values", () => {
    expect(checkExpect(state, { entries: [{ id: "e1", title: "Other" }] })).toEqual([
      'entry e1.title: expected "Other", got "T"',
    ]);
  });

  it("treats empty fields and tag lists in outbox items as absent", () => {
    const want = [
      { mutationId: "m-1", op: "put" as const, entryId: "e1", tagsAdd: ["x"], sent: false },
    ];
    expect(checkExpect(state, { outbox: want })).toEqual([]);
    expect(checkExpect(state, { outbox: [] })).toHaveLength(1);
  });
});
