import { describe, expect, it } from "vitest";

import type { Entry } from "../generated/Entry";
import {
  CARD_GAP,
  END_HEIGHT,
  HEADING_HEIGHT,
  anchorAt,
  anchorShift,
  cardHeightOf,
  dayAt,
  entryChip,
  grownAfter,
  layoutTimeline,
  linesIn,
  listLength,
  rowTop,
} from "./layout";

const NOW = Date.parse("2026-11-27T12:00:00.000Z");

function entry(id: string, pinnedAt: string, extra: Partial<Entry> = {}): Entry {
  return {
    id,
    pinnedAt,
    pinnedTz: "UTC",
    recordedAt: pinnedAt,
    recordedTz: "UTC",
    title: null,
    note: null,
    tags: [],
    deletedAt: null,
    audioStatus: "ready",
    version: 1,
    ...extra,
  };
}

const base = {
  tags: [],
  audio: [],
  serverAudio: {},
  recording: false,
  zone: "UTC",
  now: NOW,
  today: "2026-11-27",
};

describe("cards", () => {
  it("are as tall as the recording, and tall enough for what is written on them", () => {
    expect(cardHeightOf(0, false, false)).toBe(40);
    expect(cardHeightOf(0, true, true)).toBe(8 + 20 + 22 + 4 + 8 + 16);
    expect(cardHeightOf(3_600_000, true, false)).toBe(240);
  });

  it("say where the recording is on its way to the server", () => {
    expect(
      entryChip(entry("a", "2026-11-27T10:00:00.000Z", { version: 0 }), undefined)?.label,
    ).toBe("entry.onDeviceOnly");
    expect(
      entryChip(entry("a", "2026-11-27T10:00:00.000Z"), {
        entryId: "a",
        sha256: "",
        durationMs: 1,
        state: "conflict",
      })?.tone,
    ).toBe("error");
    expect(entryChip(entry("a", "2026-11-27T10:00:00.000Z"), undefined)).toBeNull();
  });
});

describe("the timeline", () => {
  const entries = [
    entry("a", "2026-11-27T10:00:00.000Z"),
    entry("b", "2026-11-27T09:00:00.000Z"),
    entry("c", "2026-11-26T09:00:00.000Z"),
    entry("gone", "2026-11-26T08:00:00.000Z", { deletedAt: "2026-11-27T00:00:00.000Z" }),
  ];

  it("lays every line out ahead, a heading before each day and an end after all", () => {
    const layout = layoutTimeline({ ...base, entries });
    expect(layout.rows.map((r) => r.row.kind)).toEqual([
      "heading",
      "entry",
      "entry",
      "heading",
      "entry",
      "end",
    ]);
    const card = cardHeightOf(null, false, false) + CARD_GAP;
    expect(layout.length).toBe(2 * HEADING_HEIGHT + 3 * card + END_HEIGHT);
    expect(rowTop(layout, 3, 0)).toBe(HEADING_HEIGHT + 2 * card);
    expect(layout.entries.get("c")).toBe(4);
  });

  it("puts the recording in progress at the top of today, and moves what is under it", () => {
    const layout = layoutTimeline({ ...base, entries, recording: true });
    expect(layout.live).toBe(1);
    const grown = grownAfter(10_000);
    expect(rowTop(layout, 2, grown)).toBe(HEADING_HEIGHT + grown);
    expect(listLength(layout, grown)).toBe(layout.length + grown);
  });

  it("makes a today for a recording when there is none", () => {
    const layout = layoutTimeline({ ...base, entries: [entries[2] as Entry], recording: true });
    expect(layout.rows[0]?.row).toEqual({ kind: "heading", date: "2026-11-27" });
    expect(layout.live).toBe(1);
  });

  it("finds the lines in view, and the day at the top with the next one pushing it", () => {
    const layout = layoutTimeline({ ...base, entries });
    const card = cardHeightOf(null, false, false) + CARD_GAP;
    expect(linesIn(layout, 0, 10, 0).map((r) => r.index)).toEqual([0]);
    const second = rowTop(layout, 3, 0);
    expect(dayAt(layout, 1, 0)).toEqual({ date: "2026-11-27", push: 0 });
    expect(dayAt(layout, second - 10, 0)).toEqual({
      date: "2026-11-27",
      push: -(HEADING_HEIGHT - 10),
    });
    expect(dayAt(layout, second + 1, 0)?.date).toBe("2026-11-26");
    expect(second).toBe(HEADING_HEIGHT + 2 * card);
  });

  it("keeps the entry in view still when a recording starts and grows above it", () => {
    const before = layoutTimeline({ ...base, entries });
    const card = cardHeightOf(null, false, false) + CARD_GAP;
    // Just past the top of "b": the first entry wholly in view is "c", under the second day.
    const anchor = anchorAt(before, HEADING_HEIGHT + card + 1, 400, 0);
    expect(anchor[0]).toEqual({
      id: "c",
      top: rowTop(before, 4, 0),
      pinned: "2026-11-26T09:00:00.000Z UTC",
    });
    expect(anchorShift(before, anchor, 0)).toBe(0);
    const during = layoutTimeline({ ...base, entries, recording: true });
    for (const elapsed of [0, 10_000, 60_000]) {
      const grown = grownAfter(elapsed);
      expect(anchorShift(during, anchor, grown)).toBe(
        rowTop(during, 5, grown) - (anchor[0]?.top ?? 0),
      );
      expect(anchorShift(during, anchor, grown)).toBe(grown);
    }
    expect(anchorShift(layoutTimeline({ ...base, entries: [] }), anchor, 0)).toBe(0);
  });

  it("does not follow an entry in view to another day, but holds the next that kept its time", () => {
    const four = [...entries.slice(0, 3), entry("d", "2026-11-25T09:00:00.000Z")];
    const before = layoutTimeline({ ...base, entries: four });
    // From just under the top: "b", "c" and "d" are in view, "b" first.
    const anchor = anchorAt(before, HEADING_HEIGHT + 1, 1000, 0);
    expect(anchor.map((m) => m.id)).toEqual(["b", "c", "d"]);
    // "b" is moved to the day of "d": the view holds "c", which kept its place.
    const moved = four.map((e) =>
      e.id === "b" ? { ...e, pinnedAt: "2026-11-25T10:00:00.000Z" } : e,
    );
    const after = layoutTimeline({ ...base, entries: moved });
    const c = after.entries.get("c") ?? -1;
    expect(anchorShift(after, anchor, 0)).toBe(rowTop(after, c, 0) - rowTop(before, 4, 0));
    // Every entry in view moved: nothing holds, the view stays.
    const all = four.map((e) => ({ ...e, pinnedAt: "2026-11-20T09:00:00.000Z" }));
    expect(anchorShift(layoutTimeline({ ...base, entries: all }), anchor, 0)).toBe(0);
  });

  it("is empty without entries", () => {
    expect(layoutTimeline({ ...base, entries: [] }).rows).toEqual([]);
  });
});
