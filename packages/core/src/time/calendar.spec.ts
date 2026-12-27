import { describe, expect, it } from "vitest";

import type { Entry } from "../sync/vector";
import { entriesOn, formatClock, formatDuration, localParts, placeEntry } from "./calendar";

const entry = (over: Partial<Entry>): Entry => ({
  id: "a",
  pinnedAt: "2026-11-10T22:30:00.000Z",
  pinnedTz: "Europe/Lisbon",
  recordedAt: "2026-11-10T22:30:00.000Z",
  recordedTz: "Europe/Lisbon",
  title: null,
  note: null,
  tags: [],
  deletedAt: null,
  audioStatus: "ready",
  version: 1,
  ...over,
});

describe("localParts", () => {
  it("gives the date and time in the zone, not in UTC", () => {
    expect(localParts("2026-11-10T23:30:00.000Z", "Europe/Bratislava")).toEqual({
      date: "2026-11-11",
      time: "00:30",
      minutes: 30,
    });
    expect(localParts("2026-11-10T23:30:00.000Z", "America/New_York")).toEqual({
      date: "2026-11-10",
      time: "18:30",
      minutes: 1110,
    });
  });
  it("writes midnight as 00, never 24", () => {
    expect(localParts("2026-07-01T00:00:00.000Z", "UTC").time).toBe("00:00");
  });
  it("reads an unknown zone as UTC instead of failing", () => {
    expect(localParts("2026-11-10T08:05:00.000Z", "Nowhere/Nothing").time).toBe("08:05");
  });
});

describe("formatClock", () => {
  it("writes a 24-hour time with seconds, in the zone", () => {
    expect(formatClock(Date.parse("2026-12-27T15:25:07.900Z"), "Europe/Bratislava")).toBe(
      "16:25:07",
    );
    expect(formatClock(Date.parse("2026-12-26T23:05:00.000Z"), "Europe/Bratislava")).toBe(
      "00:05:00",
    );
  });
});

describe("placing entries", () => {
  const now = Date.parse("2026-11-11T12:00:00.000Z");
  it("keeps an entry on its own local day, at its own clock's time", () => {
    const placed = placeEntry(entry({}), now);
    expect(placed.date).toBe("2026-11-10");
    expect(placed.time).toBe("22:30");
  });
  it("marks future entries, and never calls them recorded later", () => {
    const placed = placeEntry(entry({ pinnedAt: "2026-12-01T09:00:00.000Z" }), now);
    expect(placed.future).toBe(true);
    expect(placed.recordedLater).toBe(false);
  });
  it("does not call an entry recorded a moment after a stale 'now' a future one", () => {
    const justNow = entry({
      pinnedAt: "2026-11-11T12:00:40.000Z",
      recordedAt: "2026-11-11T12:00:40.000Z",
    });
    expect(placeEntry(justNow, now).future).toBe(false);
  });
  it("marks an entry recorded more than 30 minutes from its pinned time", () => {
    expect(placeEntry(entry({ recordedAt: "2026-11-10T23:01:00.000Z" }), now).recordedLater).toBe(
      true,
    );
    expect(placeEntry(entry({ recordedAt: "2026-11-10T22:59:00.000Z" }), now).recordedLater).toBe(
      false,
    );
  });
  it("lists a day in pinned order without deleted entries", () => {
    const list = entriesOn(
      [
        entry({ id: "late", pinnedAt: "2026-11-10T23:00:00.000Z" }),
        entry({ id: "gone", deletedAt: "2026-11-11T00:00:00.000Z" }),
        entry({ id: "early", pinnedAt: "2026-11-10T08:00:00.000Z" }),
        entry({ id: "other", pinnedAt: "2026-11-09T08:00:00.000Z" }),
      ],
      "2026-11-10",
      now,
    );
    expect(list.map((p) => p.entry.id)).toEqual(["early", "late"]);
  });
});

describe("formatDuration", () => {
  it("formats seconds, minutes and hours", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(47_400)).toBe("0:47");
    expect(formatDuration(605_000)).toBe("10:05");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
  });
});
