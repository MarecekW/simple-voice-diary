// The phone's one browse screen: every entry in one list, the newest at the top,
// with a heading before each day. Notes pinned to the future come first, above a line that
// marks "now".
import type { Entry } from "../sync/vector";
import { localParts, placeEntry, type LocalDate, type PlacedEntry } from "./calendar";

export type TimelineItem =
  | { kind: "day"; key: string; date: LocalDate; count: number }
  | { kind: "entry"; key: string; date: LocalDate; placed: PlacedEntry }
  /** Stands between what is pinned to the future and the past. Absent when nothing is. */
  | { kind: "now"; key: "now"; date: LocalDate };

/**
 * Future notes first; then day by day, newest day first; newest first inside a day.
 * The day is each entry's own local date, so two entries made minutes apart in
 * different time zones can belong to different days: sorting by the instant alone
 * would split a day in two.
 */
export function newestFirst(a: PlacedEntry, b: PlacedEntry): number {
  return (
    Number(b.future) - Number(a.future) ||
    (a.date === b.date ? 0 : a.date < b.date ? 1 : -1) ||
    (a.entry.pinnedAt === b.entry.pinnedAt
      ? a.entry.id < b.entry.id
        ? 1
        : -1
      : a.entry.pinnedAt < b.entry.pinnedAt
        ? 1
        : -1)
  );
}

export function timelineItems(
  entries: readonly Entry[],
  viewerZone: string,
  now: number,
): TimelineItem[] {
  const placed = entries
    .filter((e) => e.deletedAt === null)
    .map((e) => placeEntry(e, now))
    .sort(newestFirst);
  const counts = new Map<LocalDate, number>();
  for (const p of placed) counts.set(p.date, (counts.get(p.date) ?? 0) + 1);

  const items: TimelineItem[] = [];
  let inFuture = placed[0]?.future === true;
  let day: LocalDate | undefined;
  for (const p of placed) {
    if (inFuture && !p.future) {
      items.push({ kind: "now", key: "now", date: localParts(now, viewerZone).date });
      inFuture = false;
      // The day is named again under the line, so the first past entry is not left without one.
      day = undefined;
    }
    if (p.date !== day) {
      day = p.date;
      const part = p.future ? "ahead" : "past";
      items.push({
        kind: "day",
        key: `day-${p.date}-${part}`,
        date: p.date,
        count: counts.get(p.date) ?? 0,
      });
    }
    items.push({ kind: "entry", key: p.entry.id, date: p.date, placed: p });
  }
  return items;
}

/** The index of the item that covers `position` in a list whose items start at `offsets`. */
export function itemAt(offsets: readonly number[], position: number): number {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((offsets[mid] ?? 0) <= position) low = mid;
    else high = mid - 1;
  }
  return Math.max(0, low);
}

/** The shortest and the tallest an entry's card is drawn, in points. */
export const CARD_MIN_HEIGHT = 60;
export const CARD_MAX_HEIGHT = 240;

/**
 * How tall an entry's card is: longer recordings are taller, so the list has a rhythm to it,
 * but not in proportion, or one long entry would bury the short ones. The height grows with
 * the square root of the length: ten seconds add 28 points, a minute 70, five minutes 156.
 */
export function cardHeight(durationMs: number): number {
  const seconds = Math.max(0, durationMs) / 1000;
  return Math.min(CARD_MAX_HEIGHT, Math.round(CARD_MIN_HEIGHT + 9 * Math.sqrt(seconds)));
}

/**
 * A small waveform to stand for an entry that has no name: bar heights from 0.25 to 1,
 * always the same for the same entry and different from its neighbours. It is a mark to
 * tell entries apart, drawn from the entry's id; it is not the recording's sound.
 */
export function nameless(entryId: string, bars = 16): number[] {
  // FNV-1a over the id, then a small generator: steady across runs and platforms.
  let seed = 0x811c9dc5;
  for (let i = 0; i < entryId.length; i += 1) {
    seed ^= entryId.charCodeAt(i);
    seed = Math.imul(seed, 0x01000193) >>> 0;
  }
  const heights: number[] = [];
  for (let i = 0; i < bars; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    heights.push(0.25 + (seed / 0xffffffff) * 0.75);
  }
  return heights;
}
