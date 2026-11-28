// Which audio a device keeps: the server's stored copy of every entry of the
// last N days (or of every entry), so playing starts at once, the playhead can be dragged,
// and it works offline.
// Older copies are fetched when played and dropped again once they have aged out. Pure, so
// the rules can be tested; the phone does the downloading and deleting.
import type { AudioFile, Entry } from "../sync/vector";

export const CACHE_WINDOW_DAYS = 60;
/** What a device can be set to keep: days, or `null` for everything. */
export const CACHE_CHOICES = [30, 60, 365, null] as const;
export type CacheChoice = (typeof CACHE_CHOICES)[number];
const DAY_MS = 24 * 60 * 60 * 1000;

export type CachePlan = {
  /** Stored copies to fetch, newest entry first. */
  download: string[];
  /** Cached copies to remove: the entry is gone, or old and not played lately. */
  dropCached: string[];
  /**
   * Capture files to remove: the server has the recording, its stored copy is ready, and the
   * entry is outside the window. Never one the server has not confirmed, and never a
   * conflict file.
   */
  dropCapture: string[];
};

export function planCache(input: {
  entries: readonly Entry[];
  audio: readonly AudioFile[];
  /** Entry ids with a cached stored copy, and when each was last fetched or played (ms). */
  cached: ReadonlyMap<string, number>;
  /** Entry ids with a capture file on this phone. */
  captures: ReadonlySet<string>;
  now: number;
  /** Days to keep, or `null` for every entry. Unset: the default. */
  windowDays?: number | null;
}): CachePlan {
  const days = input.windowDays === undefined ? CACHE_WINDOW_DAYS : input.windowDays;
  const inWindow = (at: number): boolean => days === null || input.now - at <= days * DAY_MS;
  const byId = new Map(input.entries.map((e) => [e.id, e]));
  const audioOf = new Map(input.audio.map((a) => [a.entryId, a]));

  const download = input.entries
    .filter(
      (e) =>
        e.deletedAt === null &&
        e.audioStatus === "ready" &&
        !input.cached.has(e.id) &&
        inWindow(Date.parse(e.pinnedAt)),
    )
    .sort((a, b) => (a.pinnedAt < b.pinnedAt ? 1 : -1))
    .map((e) => e.id);

  const dropCached: string[] = [];
  for (const [id, usedAt] of input.cached) {
    const entry = byId.get(id);
    if (entry === undefined) dropCached.push(id);
    else if (!inWindow(Date.parse(entry.pinnedAt)) && !inWindow(usedAt)) dropCached.push(id);
  }

  const dropCapture: string[] = [];
  for (const id of input.captures) {
    const entry = byId.get(id);
    const audio = audioOf.get(id);
    if (entry === undefined || audio === undefined) continue; // recovery's business, not ours
    if (
      audio.state === "uploaded" &&
      entry.audioStatus === "ready" &&
      !inWindow(Date.parse(entry.pinnedAt))
    )
      dropCapture.push(id);
  }
  return { download, dropCached, dropCapture };
}

/**
 * How much space keeping a window takes: the server's sizes of the stored copies of the
 * entries it covers. Exact where the server has said a size, which it does for every
 * recording it has processed.
 */
export function windowBytes(input: {
  entries: readonly Entry[];
  /** The server's size of each entry's stored copy, by entry id. */
  sizes: Readonly<Record<string, number>>;
  now: number;
  windowDays: number | null;
}): number {
  let total = 0;
  for (const entry of input.entries) {
    if (entry.deletedAt !== null || entry.audioStatus !== "ready") continue;
    if (
      input.windowDays !== null &&
      input.now - Date.parse(entry.pinnedAt) > input.windowDays * DAY_MS
    )
      continue;
    total += input.sizes[entry.id] ?? 0;
  }
  return total;
}
