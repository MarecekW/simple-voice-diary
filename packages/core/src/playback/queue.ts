// What plays, and in which order: from an entry to the end of its day, in pinned
// order, never an entry pinned to the future and never a deleted one.
import type { Entry } from "../sync/vector";
import { entriesOn, placeEntry, type LocalDate } from "../time/calendar";

/** The ids to play when `fromId` is tapped: that entry and the rest of its day. */
export function queueFrom(entries: readonly Entry[], fromId: string, now: number): string[] {
  const start = entries.find((e) => e.id === fromId && e.deletedAt === null);
  if (start === undefined) return [];
  const day = entriesOn(entries, placeEntry(start, now).date, now)
    .filter((p) => !p.future)
    .map((p) => p.entry.id);
  const index = day.indexOf(fromId);
  return index < 0 ? [] : day.slice(index);
}

/** The ids the PLAY key plays: the whole of the latest day that has something to play. */
export function latestDayQueue(entries: readonly Entry[], now: number): string[] {
  const playable = entries
    .filter((e) => e.deletedAt === null)
    .map((e) => placeEntry(e, now))
    .filter((p) => !p.future);
  const latest = playable.reduce<string | undefined>(
    (max, p) => (max === undefined || p.date > max ? p.date : max),
    undefined,
  );
  if (latest === undefined) return [];
  return entriesOn(entries, latest, now)
    .filter((p) => !p.future)
    .map((p) => p.entry.id);
}

/** The days that have something to play, oldest first. */
export function playableDays(entries: readonly Entry[], now: number): LocalDate[] {
  const days = new Set<LocalDate>();
  for (const entry of entries) {
    if (entry.deletedAt !== null) continue;
    const placed = placeEntry(entry, now);
    if (!placed.future) days.add(placed.date);
  }
  return [...days].sort();
}

/** The ids to play for a whole day, from its first entry. */
export function dayQueue(entries: readonly Entry[], date: LocalDate, now: number): string[] {
  return entriesOn(entries, date, now)
    .filter((p) => !p.future)
    .map((p) => p.entry.id);
}

/**
 * The day to play after the one `entryId` is in: the next day that has something to play.
 * Undefined at the end of the diary, or when the entry is not known.
 */
export function dayAfter(
  entries: readonly Entry[],
  entryId: string,
  now: number,
): LocalDate | undefined {
  const entry = entries.find((e) => e.id === entryId);
  if (entry === undefined) return undefined;
  const date = placeEntry(entry, now).date;
  return playableDays(entries, now).find((day) => day > date);
}
