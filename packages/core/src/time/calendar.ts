// Dates and times as the diary shows them. An entry belongs to the day it had
// in its own time zone, and stands at its own local time, from wherever it is looked at.
import type { Entry } from "../sync/vector";

/** A calendar day, `YYYY-MM-DD`. */
export type LocalDate = string;

export type LocalParts = {
  date: LocalDate;
  /** `HH:mm`, 24-hour. */
  time: string;
  /** Minutes since that day's midnight. */
  minutes: number;
};

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (found === undefined) {
    found = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, found);
  }
  return found;
}

/** Answers already worked out, by instant and zone. Formatting a date is slow on a phone. */
const known = new Map<string, LocalParts>();
const KNOWN_LIMIT = 20_000;

/** The calendar date and wall-clock time of an instant in a time zone. An unknown zone reads as UTC. */
export function localParts(instant: string | number | Date, timeZone: string): LocalParts {
  // Only entry times (ISO strings) are worth remembering; "now" changes every time.
  const key = typeof instant === "string" ? `${instant}|${timeZone}` : undefined;
  if (key !== undefined) {
    const found = known.get(key);
    if (found !== undefined) return found;
  }
  const at = instant instanceof Date ? instant : new Date(instant);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = formatter(timeZone).formatToParts(at);
  } catch {
    parts = formatter("UTC").formatToParts(at);
  }
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "00";
  const hour = get("hour");
  const minute = get("minute");
  const result: LocalParts = {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${hour}:${minute}`,
    minutes: Number(hour) * 60 + Number(minute),
  };
  if (key !== undefined) {
    if (known.size >= KNOWN_LIMIT) known.clear();
    known.set(key, result);
  }
  return result;
}

const RECORDED_LATER_MS = 30 * 60 * 1000;
const FUTURE_SLACK_MS = 60 * 1000;

export type PlacedEntry = {
  entry: Entry;
  date: LocalDate;
  time: string;
  minutes: number;
  /** Pinned to a time that has not come yet: shown outlined, and not played. */
  future: boolean;
  /** Pinned in the past and recorded more than 30 minutes away from that time. */
  recordedLater: boolean;
};

/**
 * Where an entry stands in the calendar at `now`: on its own day, at the time its own clock
 * read, wherever it is looked at from. Travelling, a later entry can show an earlier time
 * than the one below it; the order is still the order they were made in.
 */
export function placeEntry(entry: Entry, now: number): PlacedEntry {
  const parts = localParts(entry.pinnedAt, entry.pinnedTz);
  const pinned = Date.parse(entry.pinnedAt);
  // "Now" on a screen is refreshed every half minute or so; an entry recorded since then is
  // not a note for the future.
  const future = pinned > now + FUTURE_SLACK_MS;
  return {
    entry,
    ...parts,
    future,
    recordedLater: !future && Math.abs(Date.parse(entry.recordedAt) - pinned) > RECORDED_LATER_MS,
  };
}

/** The entries of one day that are not deleted, in pinned order. */
export function entriesOn(entries: readonly Entry[], date: LocalDate, now: number): PlacedEntry[] {
  return entries
    .filter((e) => e.deletedAt === null)
    .map((e) => placeEntry(e, now))
    .filter((p) => p.date === date)
    .sort((a, b) =>
      a.entry.pinnedAt === b.entry.pinnedAt
        ? a.entry.id < b.entry.id
          ? -1
          : 1
        : a.entry.pinnedAt < b.entry.pinnedAt
          ? -1
          : 1,
    );
}

/** `m:ss`, or `h:mm:ss` from an hour up. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** This device's IANA time zone. */
export const deviceZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A moment's time of day with seconds, `HH:mm:ss`, 24-hour as everywhere in the diary. */
export function formatClock(at: number, timeZone = deviceZone()): string {
  // No zone in use is off by part of a minute, so the seconds are the same in all of them.
  const seconds = String(new Date(at).getUTCSeconds()).padStart(2, "0");
  return `${localParts(at, timeZone).time}:${seconds}`;
}
