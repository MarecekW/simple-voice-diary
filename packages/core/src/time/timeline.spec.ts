import { describe, expect, it } from "vitest";

import type { Entry } from "../sync/vector";
import {
  CARD_MAX_HEIGHT,
  CARD_MIN_HEIGHT,
  cardHeight,
  itemAt,
  nameless,
  timelineItems,
} from "./timeline";

const entry = (id: string, pinnedAt: string, over: Partial<Entry> = {}): Entry => ({
  id,
  pinnedAt,
  pinnedTz: "Europe/Bratislava",
  recordedAt: pinnedAt,
  recordedTz: "Europe/Bratislava",
  title: null,
  note: null,
  tags: [],
  deletedAt: null,
  audioStatus: "ready",
  version: 1,
  ...over,
});

const now = Date.parse("2026-11-11T12:00:00.000Z");
const shape = (entries: Entry[]): string[] =>
  timelineItems(entries, "Europe/Bratislava", now).map((i) =>
    i.kind === "day" ? `${i.date} (${i.count})` : i.kind === "entry" ? i.placed.entry.id : "now",
  );

describe("timelineItems", () => {
  it("lists entries newest first with a heading for each day", () => {
    expect(
      shape([
        entry("c", "2026-11-11T08:00:00.000Z"),
        entry("a", "2026-11-09T08:00:00.000Z"),
        entry("b", "2026-11-09T20:00:00.000Z"),
        entry("gone", "2026-11-10T08:00:00.000Z", { deletedAt: "2026-11-10T09:00:00.000Z" }),
      ]),
    ).toEqual(["2026-11-11 (1)", "c", "2026-11-09 (2)", "b", "a"]);
  });

  it("puts an entry on its own local day", () => {
    // 23:30 UTC is already the next day in Bratislava.
    expect(shape([entry("late", "2026-11-09T23:30:00.000Z")])).toEqual(["2026-11-10 (1)", "late"]);
  });

  it("puts future notes first, above the now-line, and names the day again under it", () => {
    expect(shape([entry("past", "2026-11-11T08:00:00.000Z")])).not.toContain("now");
    expect(
      shape([
        entry("past", "2026-11-11T08:00:00.000Z"),
        entry("soon", "2026-11-11T18:00:00.000Z"),
        entry("later", "2026-12-24T18:00:00.000Z"),
      ]),
    ).toEqual([
      "2026-12-24 (1)",
      "later",
      "2026-11-11 (2)",
      "soon",
      "now",
      "2026-11-11 (2)",
      "past",
    ]);
  });

  it("has unique keys even when a day stands on both sides of the now-line", () => {
    const keys = timelineItems(
      [entry("past", "2026-11-11T08:00:00.000Z"), entry("soon", "2026-11-11T18:00:00.000Z")],
      "Europe/Bratislava",
      now,
    ).map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("keeps a day together when its entries were made in different time zones", () => {
    const items = timelineItems(
      [
        entry("x", "2026-11-11T00:00:00.000Z"),
        entry("y", "2026-11-10T23:45:00.000Z", { pinnedTz: "Europe/Lisbon" }),
        entry("z", "2026-11-10T23:30:00.000Z"),
      ],
      "Europe/Bratislava",
      now,
    );
    // x and z are on the 11th in Bratislava; y, said between them, is still the 10th in Lisbon.
    expect(items.map((i) => (i.kind === "entry" ? i.placed.entry.id : i.key))).toEqual([
      "day-2026-11-11-past",
      "x",
      "z",
      "day-2026-11-10-past",
      "y",
    ]);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it("is empty for an empty diary", () => {
    expect(shape([])).toEqual([]);
  });
});

describe("itemAt", () => {
  it("finds the item covering a position", () => {
    const offsets = [0, 36, 100, 164];
    expect(itemAt(offsets, 0)).toBe(0);
    expect(itemAt(offsets, 35)).toBe(0);
    expect(itemAt(offsets, 36)).toBe(1);
    expect(itemAt(offsets, 150)).toBe(2);
    expect(itemAt(offsets, 9999)).toBe(3);
    expect(itemAt(offsets, -5)).toBe(0);
    expect(itemAt([], 10)).toBe(0);
  });
});

describe("cardHeight", () => {
  it("grows with the length, quickly at first and ever more slowly", () => {
    expect(cardHeight(0)).toBe(CARD_MIN_HEIGHT);
    expect(cardHeight(60_000)).toBe(CARD_MIN_HEIGHT + 70);
    const steps = [3_000, 10_000, 60_000, 180_000, 300_000].map(cardHeight);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    // Short entries can be told apart at a glance.
    expect(cardHeight(20_000) - cardHeight(4_000)).toBeGreaterThanOrEqual(20);
    // Ten times the length is nowhere near ten times the height.
    expect(cardHeight(600_000)).toBeLessThan(2 * cardHeight(60_000));
  });
  it("stops at a ceiling and never goes under the floor", () => {
    expect(cardHeight(3 * 3_600_000)).toBe(CARD_MAX_HEIGHT);
    expect(cardHeight(-5)).toBe(CARD_MIN_HEIGHT);
  });
});

describe("nameless", () => {
  it("draws the same bars for the same entry and other bars for another", () => {
    const a = nameless("01a1cb56-50cc-7633-a5d5-ff9894d94f0a");
    expect(nameless("01a1cb56-50cc-7633-a5d5-ff9894d94f0a")).toEqual(a);
    expect(nameless("01a1cb56-50cc-7633-a5d5-ff9894d94f0b")).not.toEqual(a);
    expect(a).toHaveLength(16);
  });
  it("keeps every bar tall enough to see and no taller than the row", () => {
    for (const h of nameless("x", 200)) {
      expect(h).toBeGreaterThanOrEqual(0.25);
      expect(h).toBeLessThanOrEqual(1);
    }
  });
});
