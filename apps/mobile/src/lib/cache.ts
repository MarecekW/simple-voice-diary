// Keeps the right audio on the phone (the rules are `planCache` in packages/core): fetches
// the stored copies of the entries of the chosen window so they play at once and offline,
// and clears out what has aged past it. What it is doing is published for the settings
// ("Kept on this phone") and for the timeline, which marks what cannot play offline.
import { CACHE_CHOICES, CACHE_WINDOW_DAYS, planCache, type CacheChoice } from "@repo/core";
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import * as SecureStore from "~/lib/secure-store";

import { useSyncStatus } from "~/lib/diary";
import { readState, syncStatus } from "~/lib/engine";
import { audioDirectory, cacheDirectory, cachedFile, captureFile } from "~/lib/engine/audio-files";
import { storedCopy } from "~/lib/player";
import { liveRecording } from "~/lib/recorder";

export { CACHE_CHOICES, type CacheChoice };

/** Copies are not fetched in the background below this much free space. */
const FLOOR_BYTES = 1024 ** 3;

const WINDOW_KEY = "pref-cache-days";
/** How many days of recordings this phone keeps ready to play, or `null` for all. A setting of the phone, not the account. */
export function cacheChoice(): CacheChoice {
  const saved = SecureStore.getItem(WINDOW_KEY);
  if (saved === "all") return null;
  const days = Number(saved);
  return CACHE_CHOICES.find((option) => option === days) ?? CACHE_WINDOW_DAYS;
}
export function setCacheChoice(choice: CacheChoice): void {
  SecureStore.setItem(WINDOW_KEY, choice === null ? "all" : String(choice));
  // Brought in line at once: older copies go, or newer ones are fetched.
  void tendCache();
}

/** What is kept, and what fetching is doing; for the settings and the timeline. */
export type CacheStatus = {
  /** Entries whose audio can play on this phone without the server. */
  playable: ReadonlySet<string>;
  /** Copies kept, and their size in bytes (recordings made here not counted). */
  copies: number;
  bytes: number;
  /** Copies of older entries kept because they were played lately (outside the window). */
  extra: { count: number; bytes: number };
  /** While copies are being fetched: how many of how many. */
  fetching: { done: number; of: number } | undefined;
  /** Why fetching waits, if it does. */
  waiting: "offline" | "space" | undefined;
};
let status: CacheStatus = {
  playable: new Set(),
  copies: 0,
  bytes: 0,
  extra: { count: 0, bytes: 0 },
  fetching: undefined,
  waiting: undefined,
};
const listeners = new Set<() => void>();
export const cacheStatus = (): CacheStatus => status;
export function subscribeCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
/**
 * Whether an entry cannot be played now: the server is out of reach and its audio is not on
 * the phone. While the server can be reached, every entry can.
 */
export function useNotPlayableOffline(): (entryId: string) => boolean {
  const offline = useSyncStatus().reach !== "ok";
  const { playable } = useSyncExternalStore(subscribeCache, cacheStatus);
  return (entryId) => offline && !playable.has(entryId);
}
function publish(change: Partial<CacheStatus>): void {
  status = { ...status, ...change };
  for (const listener of listeners) listener();
}

const DAY_MS = 86_400_000;

/** What is on the phone now: copies (with their size and when last used) and recordings made here. */
function onPhone(): {
  cached: Map<string, number>;
  sizes: Map<string, number>;
  captures: Set<string>;
} {
  const cached = new Map<string, number>();
  const sizes = new Map<string, number>();
  const cache = cacheDirectory();
  if (cache.exists)
    for (const item of cache.list())
      if (item instanceof File && item.name.endsWith(".m4a")) {
        const id = item.name.slice(0, -4);
        cached.set(id, item.lastModified ?? Date.now());
        sizes.set(id, item.size);
      }
  const captures = new Set<string>();
  const audio = audioDirectory();
  if (audio.exists)
    for (const item of audio.list())
      if (item instanceof File && item.name.endsWith(".aac") && item.size > 0)
        captures.add(item.name.slice(0, -4));
  return { cached, sizes, captures };
}

/** Counts what is kept and which entries can play offline. */
function measure(pinnedAt: ReadonlyMap<string, number>, choice: CacheChoice): void {
  const { cached, sizes, captures } = onPhone();
  let bytes = 0;
  const extra = { count: 0, bytes: 0 };
  for (const [id, size] of sizes) {
    bytes += size;
    const at = pinnedAt.get(id);
    if (choice !== null && at !== undefined && Date.now() - at > choice * DAY_MS) {
      extra.count += 1;
      extra.bytes += size;
    }
  }
  publish({
    playable: new Set([...cached.keys(), ...captures]),
    copies: cached.size,
    bytes,
    extra,
  });
}

let tending = false;

/** Safe to call often (after each sync): one run at a time, and never during a recording. */
export async function tendCache(): Promise<void> {
  if (tending || liveRecording() !== undefined) return;
  tending = true;
  try {
    const state = await readState();
    if (state === undefined) return;
    const choice = cacheChoice();
    const pinnedAt = new Map(state.entries.map((e) => [e.id, Date.parse(e.pinnedAt)]));
    const { cached, captures } = onPhone();
    const plan = planCache({
      entries: state.entries,
      audio: state.audio,
      cached,
      captures,
      now: Date.now(),
      windowDays: choice,
    });
    for (const id of plan.dropCached) {
      const file = cachedFile(id);
      if (file.exists) file.delete();
    }
    for (const id of plan.dropCapture) {
      const file = captureFile(id);
      if (file.exists) file.delete();
    }
    measure(pinnedAt, choice);
    // One at a time, newest first; a failure simply ends this round. Nothing is fetched
    // while the server is out of reach, nor when the phone is low on space.
    const waiting = (): CacheStatus["waiting"] =>
      syncStatus().reach !== "ok"
        ? "offline"
        : Paths.availableDiskSpace < FLOOR_BYTES
          ? "space"
          : undefined;
    publish({ waiting: plan.download.length > 0 ? waiting() : undefined });
    if (status.waiting !== undefined) return;
    let done = 0;
    publish({
      fetching: plan.download.length > 0 ? { done, of: plan.download.length } : undefined,
    });
    for (const id of plan.download) {
      if (liveRecording() !== undefined) break;
      const reason = waiting();
      if (reason !== undefined) {
        publish({ waiting: reason });
        break;
      }
      if ((await storedCopy(id)) === undefined) break;
      done += 1;
      publish({ fetching: { done, of: plan.download.length } });
    }
    measure(pinnedAt, choice);
  } catch {
    // Housekeeping never gets in the way; the next sync tries again.
  } finally {
    publish({ fetching: undefined });
    tending = false;
  }
}

/**
 * Removes the copies of older entries kept because they were played lately: they are
 * fetched again if played. Copies inside the window, and recordings the server does not
 * have yet, are never touched.
 */
export async function removeOlderCopies(): Promise<void> {
  const state = await readState();
  const choice = cacheChoice();
  if (state === undefined || choice === null) return;
  const pinnedAt = new Map(state.entries.map((e) => [e.id, Date.parse(e.pinnedAt)]));
  for (const [id] of onPhone().cached) {
    const at = pinnedAt.get(id);
    if (at === undefined || Date.now() - at > choice * DAY_MS) {
      const file = cachedFile(id);
      if (file.exists) file.delete();
    }
  }
  measure(pinnedAt, choice);
}
