import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type { AudioFile, Entry } from "../sync/vector";
import { planCache, windowBytes, type CachePlan } from "./cache";

type CaseEntry = Pick<Entry, "id" | "pinnedAt"> & Partial<Entry>;
const file = fileURLToPath(new URL("../../../../spec/rules/cache-plan.json", import.meta.url));
const cases = JSON.parse(readFileSync(file, "utf8")) as {
  now: string;
  plans: {
    name: string;
    entries: CaseEntry[];
    audio?: Pick<AudioFile, "entryId" | "state">[];
    cached?: Record<string, string>;
    captures?: string[];
    windowDays?: number | null;
    expected: Partial<CachePlan>;
  }[];
  windowBytes: {
    name: string;
    entries: CaseEntry[];
    sizes: Record<string, number>;
    windowDays: number | null;
    bytes: number;
  }[];
};
const now = Date.parse(cases.now);

const entry = (e: CaseEntry): Entry => ({
  pinnedTz: "UTC",
  recordedAt: e.pinnedAt,
  recordedTz: "UTC",
  title: null,
  note: null,
  tags: [],
  deletedAt: null,
  audioStatus: "ready",
  version: 2,
  ...e,
});

describe("planCache (spec/rules/cache-plan.json)", () => {
  it.each(cases.plans)("$name", (c) => {
    const plan = planCache({
      entries: c.entries.map(entry),
      audio: (c.audio ?? []).map((a) => ({ ...a, sha256: "x", durationMs: 1000 })),
      cached: new Map(Object.entries(c.cached ?? {}).map(([id, at]) => [id, Date.parse(at)])),
      captures: new Set(c.captures),
      now,
      ...("windowDays" in c ? { windowDays: c.windowDays } : {}),
    });
    const { download, dropCached, dropCapture } = c.expected;
    if (download) expect(plan.download).toEqual(download);
    if (dropCached) expect([...plan.dropCached].sort()).toEqual(dropCached);
    if (dropCapture) expect([...plan.dropCapture].sort()).toEqual(dropCapture);
  });
});

describe("windowBytes (spec/rules/cache-plan.json)", () => {
  it.each(cases.windowBytes)("$name", (c) => {
    expect(
      windowBytes({ entries: c.entries.map(entry), sizes: c.sizes, now, windowDays: c.windowDays }),
    ).toBe(c.bytes);
  });
});
