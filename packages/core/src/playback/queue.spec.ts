import { describe, expect, it } from "vitest";

import type { Entry } from "../sync/vector";
import { dayAfter, dayQueue, latestDayQueue, playableDays, queueFrom } from "./queue";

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
const diary = [
  entry("mon-1", "2026-11-09T08:00:00.000Z"),
  entry("wed-2", "2026-11-11T09:00:00.000Z"),
  entry("wed-1", "2026-11-11T07:00:00.000Z"),
  entry("wed-gone", "2026-11-11T08:00:00.000Z", { deletedAt: "2026-11-11T08:30:00.000Z" }),
  entry("wed-future", "2026-11-11T18:00:00.000Z"),
  entry("wed-3", "2026-11-11T11:00:00.000Z"),
];

describe("queueFrom", () => {
  it("plays from the tapped entry to the end of its day, in pinned order", () => {
    expect(queueFrom(diary, "wed-2", now)).toEqual(["wed-2", "wed-3"]);
    expect(queueFrom(diary, "wed-1", now)).toEqual(["wed-1", "wed-2", "wed-3"]);
  });
  it("does not run on into another day", () => {
    expect(queueFrom(diary, "mon-1", now)).toEqual(["mon-1"]);
  });
  it("plays nothing for a future, deleted or unknown entry", () => {
    expect(queueFrom(diary, "wed-future", now)).toEqual([]);
    expect(queueFrom(diary, "wed-gone", now)).toEqual([]);
    expect(queueFrom(diary, "nope", now)).toEqual([]);
  });
});

describe("latestDayQueue", () => {
  it("is the latest day that has something to play, from its first entry", () => {
    expect(latestDayQueue(diary, now)).toEqual(["wed-1", "wed-2", "wed-3"]);
  });
  it("ignores a day that only holds future notes", () => {
    const later = [...diary, entry("xmas", "2026-12-24T18:00:00.000Z")];
    expect(latestDayQueue(later, now)).toEqual(["wed-1", "wed-2", "wed-3"]);
  });
  it("is empty for an empty diary", () => {
    expect(latestDayQueue([], now)).toEqual([]);
  });
});

describe("days to play", () => {
  it("lists the days that have something to play, oldest first", () => {
    expect(playableDays(diary, now)).toEqual(["2026-11-09", "2026-11-11"]);
  });
  it("plays a whole day from its first entry, without future or deleted entries", () => {
    expect(dayQueue(diary, "2026-11-11", now)).toEqual(["wed-1", "wed-2", "wed-3"]);
    expect(dayQueue(diary, "2026-11-10", now)).toEqual([]);
  });
  it("finds the next day with entries, skipping empty days, and stops at the end", () => {
    expect(dayAfter(diary, "mon-1", now)).toBe("2026-11-11");
    expect(dayAfter(diary, "wed-2", now)).toBeUndefined();
    expect(dayAfter(diary, "nope", now)).toBeUndefined();
  });
});
