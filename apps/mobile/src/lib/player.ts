// Playback, outside any component like the recorder. It plays a queue of entries one after
// another from files on this device: the server's stored copy once it exists, downloaded and
// kept; otherwise the capture file made here. Between entries the deck is heard to move on:
// a key clunk, and a clunk with tape winding when the day changes. Louder entries are turned
// down to a common level; nothing is ever turned up, and the stored audio is never modified.
//
// It goes on with the screen off and shows on the lock screen with play, pause and seek.
import { DEFAULT_SETTINGS, gainFor, stepMs, type PlaybackPrefs } from "@repo/core";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "~/lib/secure-store";
import { Easing, makeMutable, withTiming } from "react-native-reanimated";

import { CLIENT_VERSION } from "~/lib/api";
import {
  cacheDirectory,
  cachedFile,
  captureFile,
  setDiaryAudioMode,
} from "~/lib/engine/audio-files";
import { syncStatus } from "~/lib/engine";
import { lockScreenArt } from "~/lib/lock-screen-art";
import { getSession } from "~/lib/session";
import { STEP_SOUNDS } from "~/lib/step-sounds";

/** One entry to play. */
export type PlayItem = {
  id: string;
  /** The server has its stored copy ready. */
  stored: boolean;
  /** The entry's local date, to know when playback crosses into another day. */
  day: string;
  /** The server's loudness measurement, when it has one. */
  loudnessLufs: number | null;
  /** What the lock screen shows: the entry's name, and its day and time. */
  title: string;
  subtitle: string;
};

const playbackPrefs = (settings: PlaybackPrefs): PlaybackPrefs => ({
  transitionSounds: settings.transitionSounds,
  transitionSoundVolume: settings.transitionSoundVolume,
  loudnessMatching: settings.loudnessMatching,
  playbackGapMs: settings.playbackGapMs,
});
/** What the user chose in settings (synced through the server). */
let prefs = playbackPrefs(DEFAULT_SETTINGS);
export function applySettings(next: PlaybackPrefs): void {
  prefs = playbackPrefs(next);
}

export type PlayerSnapshot = {
  status: "idle" | "loading" | "playing" | "paused";
  /** The entry being played. */
  entryId: string | undefined;
  /** Its place in the queue, from 1, and the queue's length. */
  position: number;
  count: number;
  /** What was searched for, when the queue is what a search found. */
  source: string | undefined;
  elapsedMs: number;
  /** The length of the entry being played, once the player knows it; 0 before. */
  durationMs: number;
  /** How far the entry's copy has been fetched, 0 to 1, while it is fetched to be played. */
  fetched: number | undefined;
  /**
   * The last entry passed over because its audio could not be had, and why: not on this
   * device while offline, or the fetch failed. Said in the display; gone when one plays.
   */
  missed: { at: number; why: "offline" | "failed" } | undefined;
  /**
   * The playhead can be moved. The capture file made on this device is a raw AAC stream,
   * which Android cannot seek in; the server's stored copy can.
   */
  seekable: boolean;
  /** The speed kept by the user (1 = normal). */
  rate: number;
  /** A speed held for the moment, while a finger is on it in the strip. */
  heldRate: number | undefined;
  /** When an entry ends, go on to the next one of the queue. Off: stop there. */
  autoplay: boolean;
  /** When a day ends, go on to the day after it. Off (as it starts out): stop there. */
  autoplayDays: boolean;
};

const IDLE: PlayerSnapshot = {
  status: "idle",
  entryId: undefined,
  position: 0,
  count: 0,
  source: undefined,
  elapsedMs: 0,
  durationMs: 0,
  fetched: undefined,
  missed: undefined,
  seekable: false,
  rate: 1,
  heldRate: undefined,
  autoplay: true,
  autoplayDays: false,
};

/** How long the display says that an entry could not be played. */
const MISSED_SHOWN_MS = 6000;

const AUTOPLAY_KEY = "pref-autoplay";
const AUTOPLAY_DAYS_KEY = "pref-autoplay-days";
let snapshot: PlayerSnapshot = {
  ...IDLE,
  autoplay: SecureStore.getItem(AUTOPLAY_KEY) !== "off",
  autoplayDays: SecureStore.getItem(AUTOPLAY_DAYS_KEY) === "on",
};
/** What the user keeps from one playback to the next. */
const kept = (): Pick<PlayerSnapshot, "autoplay" | "autoplayDays" | "rate"> => ({
  autoplay: snapshot.autoplay,
  autoplayDays: snapshot.autoplayDays,
  rate: snapshot.rate,
});
/** The queue ends with its last entry (one played for itself, or what a search found): no day follows it. */
let alone = false;
/** An entry is held in front of the list (the diary screen says so). */
let inFront = false;
export function setInFront(on: boolean): void {
  inFront = on;
}
/** Asked, at the end of a day, for the day that follows the entry just played. */
let followingDay: ((lastEntryId: string) => PlayItem[]) | undefined;
/** The diary screen says how to find the next day; the player does not know the diary. */
export function setFollowingDay(provider: typeof followingDay): void {
  followingDay = provider;
}
/** Asked before each entry of a longer queue: one deleted since the queue was made is passed over. */
let isDeleted: ((entryId: string) => boolean) | undefined;
export function setIsDeleted(provider: typeof isDeleted): void {
  isDeleted = provider;
}
/** The playhead is being dragged: the player's own reports of its position are ignored. */
let scrubbing = false;
let scrubFromMs = 0;
/** Where in the first entry to begin, when continuing. */
let startAtMs = 0;
/** PAUSE was pressed while an entry was loading. */
let holdWhenLoaded = false;
const listeners = new Set<() => void>();
let player: AudioPlayer | undefined;
let queue: PlayItem[] = [];
let tones: AudioPlayer | undefined;
let index = -1;
/** Changes whenever playback is started or stopped, so a slow download cannot start a stale queue. */
let run = 0;

/**
 * How far through the entry playback is, 0 to 1, for whatever draws the playhead. It lives
 * on the UI thread and glides from one player report to the next, so drawing it costs no
 * React render (the player reports twenty times a second).
 */
export const playProgress = makeMutable(0);
/**
 * Whose progress that is. The number changes at once and the list is redrawn a moment
 * later, so a card checks that the number is still its own; an entry that has just ended
 * stays full until its mark is taken away, instead of dropping to nothing first.
 */
export const playProgressEntry = makeMutable<string | undefined>(undefined);

/** Everything about playback except the running position: it changes a few times per entry. */
export type PlayerHead = Omit<PlayerSnapshot, "elapsedMs">;
let head: PlayerHead = (({ elapsedMs: _elapsedMs, ...rest }) => rest)(snapshot);

function set(next: Partial<PlayerSnapshot>, glide = true): void {
  snapshot = { ...snapshot, ...next };
  const { elapsedMs, ...rest } = snapshot;
  const keys = Object.keys(rest) as (keyof PlayerHead)[];
  if (keys.some((key) => rest[key] !== head[key])) head = rest;
  const fraction = rest.durationMs > 0 ? Math.min(1, elapsedMs / rest.durationMs) : 0;
  // With nothing playing the last entry's progress is left as it was: its card lets go
  // of its mark from where the playhead stood, not from the top.
  if (rest.entryId !== undefined) {
    if (playProgressEntry.value !== rest.entryId) playProgressEntry.value = rest.entryId;
    playProgress.value =
      glide && fraction > 0
        ? withTiming(fraction, { duration: 70, easing: Easing.linear })
        : fraction;
  }
  for (const listener of listeners) listener();
}

export const getPlayerSnapshot = (): PlayerSnapshot => snapshot;
/** An entry plays, or will by itself once it is loaded (between two entries, unless PAUSE was pressed). */
export const playsOn = (): boolean =>
  snapshot.status === "playing" || (snapshot.status === "loading" && !holdWhenLoaded);
/** The same without the running position; its identity changes only when something else does. */
export const getPlayerHead = (): PlayerHead => head;
export function subscribePlayer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type Source = { file: File; seekable: boolean };

const downloads = new Map<string, Promise<File | undefined>>();

/** The server's stored copy of an entry, from the cache or fetched now. */
export function storedCopy(
  entryId: string,
  progress?: (share: number) => void,
): Promise<File | undefined> {
  const cached = cachedFile(entryId);
  if (cached.exists && cached.size > 0) return Promise.resolve(cached);
  // One download per entry at a time: two would write to the same temporary file.
  let download = downloads.get(entryId);
  if (download === undefined) {
    download = fetchStoredCopy(entryId, progress).finally(() => downloads.delete(entryId));
    downloads.set(entryId, download);
  }
  return download;
}

async function fetchStoredCopy(
  entryId: string,
  progress?: (share: number) => void,
): Promise<File | undefined> {
  const session = getSession();
  if (session === null) return undefined;
  try {
    const directory = cacheDirectory();
    if (!directory.exists) directory.create({ intermediates: true });
    // Downloaded under another name first: a broken download never looks like a finished one.
    const partial = new File(directory, `${entryId}.part`);
    if (partial.exists) partial.delete();
    // No limit on the whole download: a long recording is slow on a poor line. A download
    // that goes quiet is ended by the platform's own read timeout (OkHttp, URLSession).
    await File.downloadFileAsync(`${session.serverUrl}/api/v1/entries/${entryId}/audio`, partial, {
      // The server refuses any request that does not say which client version is asking.
      headers: { Authorization: `Bearer ${session.token}`, "X-Client-Version": CLIENT_VERSION },
      onProgress: ({ bytesWritten, totalBytes }) => {
        if (totalBytes > 0) progress?.(Math.min(1, bytesWritten / totalBytes));
      },
    });
    const target = cachedFile(entryId);
    // An empty leftover would make the move fail on every try.
    if (target.exists) target.delete();
    await partial.move(target);
    return target;
  } catch {
    return undefined;
  }
}

/**
 * A local file of an entry's audio: the stored copy when there is one (fetched if it is
 * not on the phone), else the capture made here. Also what is shared and saved.
 */
export async function sourceOf(
  item: Pick<PlayItem, "id" | "stored">,
  progress?: (share: number) => void,
): Promise<Source | undefined> {
  if (item.stored) {
    const stored = await storedCopy(item.id, progress);
    if (stored !== undefined) return { file: stored, seekable: true };
  }
  const capture = captureFile(item.id);
  if (capture.exists && capture.size > 0) return { file: capture, seekable: false };
  return undefined;
}

/**
 * The step under way between two entries: how far its sound must play, whether it has been
 * heard to play yet, whether something outside has paused it since, and how it ends.
 */
let step: { untilMs: number; heard: boolean; interrupted: boolean; end: () => void } | undefined;
/**
 * The foreground's fallback, should the sound's reports never come. It also ends a step that
 * another app took the sound from for good (the system resumes only a passing interruption):
 * then the next entry waits, loaded, and does not take the sound back by itself.
 */
const STEP_SLACK_MS = 1000;

function ensureTones(): AudioPlayer {
  if (tones === undefined) {
    tones = createAudioPlayer(null, { updateInterval: 50 });
    tones.addListener("playbackStatusUpdate", (status) => {
      const current = step;
      if (current === undefined) {
        // Between steps the sound is not wanted, whoever started it (a media key).
        if (status.playing) tones?.pause();
        return;
      }
      if (status.playing) current.heard = true;
      // Reports from before this step's sound began (the last step's, or its loading) are
      // not its own. A pause from outside (a notification sound, a call) is waited out: the
      // system resumes the sound and the step goes on, as it does an entry.
      if (!current.heard) return;
      current.interrupted = !status.playing && !status.didJustFinish;
      if (status.didJustFinish || status.currentTime * 1000 >= current.untilMs) current.end();
    });
  }
  return tones;
}

/**
 * The step from one entry to the next: a pause, with the deck's sound in it unless that is
 * turned off. It is timed by how far a sound has played (the step's sound, padded with
 * silence, or silence alone), not by a timer: JavaScript timers stop while the phone is
 * locked, and a sound's reports do not. The sound plays on until the next entry starts.
 */
async function playStep(kind: "entry" | "day"): Promise<void> {
  const untilMs = stepMs(kind, prefs);
  if (untilMs === 0) return;
  try {
    const audio = ensureTones();
    audio.volume = prefs.transitionSoundVolume;
    audio.replace(STEP_SOUNDS[prefs.transitionSounds ? kind : "silence"]);
    await new Promise<void>((resolve) => {
      const current = {
        untilMs,
        heard: false,
        interrupted: false,
        end: () => {
          if (step === current) step = undefined;
          resolve();
        },
      };
      step = current;
      audio.play();
      setTimeout(() => {
        if (current.interrupted) holdWhenLoaded = true;
        current.end();
      }, untilMs + STEP_SLACK_MS);
    });
  } catch {
    // a missing sound must not stop the diary from playing
  }
}

function ensurePlayer(): AudioPlayer {
  if (player === undefined) {
    player = createAudioPlayer(null, { updateInterval: 50 });
    player.addListener("playbackStatusUpdate", (status) => {
      // Nothing plays while the deck says nothing does: a media key can reach a player the
      // diary has finished with.
      if (snapshot.status === "idle") {
        if (status.playing) player?.pause();
        return;
      }
      if (snapshot.status === "loading") return;
      if (status.didJustFinish) {
        // An entry held in front is being listened to for itself: nothing follows it.
        if (snapshot.autoplay && !inFront) void advance(run, { after: true });
        else stop();
        return;
      }
      // The lock screen, a headset, a call or another app pause and resume the player too:
      // the deck says what the player does. A player that is not ready yet, or is
      // buffering, is not playing for a moment without being paused.
      if (status.isLoaded && !status.isBuffering) {
        if (!status.playing && snapshot.status === "playing") {
          set({ status: "paused" });
          remember(true);
        } else if (status.playing && snapshot.status === "paused") {
          set({ status: "playing" });
        }
      }
      if (scrubbing) {
        set({ durationMs: Math.round(status.duration * 1000) });
      } else {
        set({
          elapsedMs: Math.round(status.currentTime * 1000),
          durationMs: Math.round(status.duration * 1000),
        });
        remember();
      }
    });
  }
  return player;
}

// ---- where playback was, for "continue" after the app was closed

export type SavedPlayback = {
  ids: string[];
  index: number;
  elapsedMs: number;
  /** Absent in a file an older version wrote. */
  alone?: boolean;
  source?: string;
};
const savedFile = (): File => new File(Paths.document, "playback.json");
let lastSavedAt = 0;

/** Remembers the queue and the place in it. Called as playback moves, not on every report. */
function remember(force = false): void {
  const now = Date.now();
  if (!force && now - lastSavedAt < 2000) return;
  lastSavedAt = now;
  try {
    const file = savedFile();
    if (queue.length === 0 || index < 0) {
      if (file.exists) file.delete();
      return;
    }
    const saved: SavedPlayback = {
      ids: queue.map((item) => item.id),
      index,
      elapsedMs: snapshot.elapsedMs,
      alone,
      source: snapshot.source,
    };
    if (!file.exists) file.create();
    file.writeSync(JSON.stringify(saved));
  } catch {
    // remembering is a convenience; playing does not depend on it
  }
}

/** What was playing when the app was last closed, if anything. */
export function savedPlayback(): SavedPlayback | undefined {
  try {
    const file = savedFile();
    if (!file.exists) return undefined;
    const saved = JSON.parse(file.textSync()) as SavedPlayback;
    return saved.ids.length > 0 && saved.index >= 0 && saved.index < saved.ids.length
      ? saved
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Plays the next entry of the queue that has audio; ends when there is none left. `byHand`:
 * NEXT was pressed, which goes into the next day whatever the autoplay settings say. `back`: BACK
 * was pressed at this place in the queue, so one that cannot be played is passed over toward the start.
 */
async function advance(
  forRun: number,
  {
    after = false,
    byHand = false,
    back,
  }: { after?: boolean; byHand?: boolean; back?: number } = {},
): Promise<void> {
  const left = queue[index];
  const passOver = (): void => {
    startAtMs = 0;
    if (back === undefined) return;
    if (index > 0) index -= 2;
    else {
      // Nothing before it can be played: the one it went back from starts again.
      index = back - 1;
      back = undefined;
    }
  };
  while (forRun === run) {
    const previous = queue[index];
    index += 1;
    let item = queue[index];
    if (
      item === undefined &&
      previous !== undefined &&
      (byHand || (snapshot.autoplay && snapshot.autoplayDays)) &&
      !alone
    ) {
      // The day is over: on to the day after it, if that was asked for and there is one.
      const more = followingDay?.(previous.id) ?? [];
      if (more.length > 0) {
        queue = [...queue, ...more];
        set({ count: queue.length });
        item = queue[index];
      }
    }
    if (item === undefined) {
      stop();
      return;
    }
    if (queue.length > 1 && isDeleted?.(item.id) === true) {
      passOver();
      continue;
    }
    set({
      status: "loading",
      entryId: item.id,
      position: index + 1,
      elapsedMs: 0,
      durationMs: 0,
      seekable: false,
      fetched: undefined,
    });
    const [source] = await Promise.all([
      sourceOf(item, (share) => {
        if (forRun === run && snapshot.entryId === item.id) set({ fetched: share });
      }),
      // The tone marks the step from one entry to the next; the next one loads meanwhile.
      after && left !== undefined
        ? playStep(left.day === item.day ? "entry" : "day")
        : Promise.resolve(),
    ]);
    if (forRun !== run) return;
    if (source === undefined) {
      const missed = {
        at: Date.now(),
        why: syncStatus().reach === "ok" ? "failed" : "offline",
      } as const;
      set({ fetched: undefined, missed });
      // Said for a few seconds; a newer one, or an entry that plays, takes its place sooner.
      setTimeout(() => {
        if (snapshot.missed === missed) set({ missed: undefined });
      }, MISSED_SHOWN_MS);
      // The step's pause and sound were for this one; the next try follows at once.
      after = false;
      passOver();
      continue;
    }
    const [, artworkUrl] = await Promise.all([
      setDiaryAudioMode().catch(() => undefined),
      lockScreenArt(),
    ]);
    if (forRun !== run) return;
    const audio = ensurePlayer();
    audio.volume = gainFor(item.loudnessLufs, prefs.loudnessMatching);
    audio.replace({ uri: source.file.uri });
    if (startAtMs > 0 && source.seekable)
      void audio.seekTo(startAtMs / 1000).catch(() => undefined);
    startAtMs = 0;
    remember(true);
    audio.setPlaybackRate(snapshot.heldRate ?? snapshot.rate, "high");
    try {
      audio.setActiveForLockScreen(
        true,
        { title: item.title, artist: item.subtitle, artworkUrl },
        { showSeekBackward: true, showSeekForward: true },
      );
    } catch {
      // The lock screen is a convenience; the entry plays without it.
    }
    // PAUSE pressed while this entry was loading: it is ready, and waits.
    if (holdWhenLoaded) {
      holdWhenLoaded = false;
      tones?.pause();
      set({ status: "paused", seekable: source.seekable });
      return;
    }
    audio.play();
    // Only now: pausing the step's sound first could give up the audio focus between entries.
    tones?.pause();
    // Playing: what was said about one passed over before is old news.
    set({ status: "playing", seekable: source.seekable, fetched: undefined, missed: undefined });
    return;
  }
}

/** Starts playing these entries in order, replacing whatever was playing; `from` continues where it was. */
export function play(
  items: PlayItem[],
  from?: { index?: number; elapsedMs?: number; alone?: boolean; source?: string | undefined },
): void {
  if (items.length === 0) return;
  run += 1;
  step?.end();
  alone = from?.alone === true;
  holdWhenLoaded = false;
  player?.pause();
  tones?.pause();
  queue = items;
  // Continuing: begin at the remembered entry and place.
  index = (from?.index ?? 0) - 1;
  startAtMs = from?.elapsedMs ?? 0;
  set({
    ...IDLE,
    ...kept(),
    status: "loading",
    count: items.length,
    source: from?.source,
  });
  void advance(run);
}

export function pause(): void {
  if (snapshot.status === "loading") {
    holdWhenLoaded = true;
    // Between entries the step ends at once and the next entry waits, loaded. It is also
    // the way out when another app took the sound for good in the middle of a step.
    step?.end();
    tones?.pause();
    return;
  }
  if (snapshot.status !== "playing") return;
  player?.pause();
  set({ status: "paused" });
  remember(true);
}

export function resume(): void {
  holdWhenLoaded = false;
  if (snapshot.status !== "paused") return;
  player?.play();
  set({ status: "playing" });
}

/**
 * Dragging the playhead. While it is held, the position shown is the finger's, and the
 * player is only told where to go when it is let go: seeking on every movement makes the
 * position jump between the old place and the new one.
 */
export function scrubStart(): void {
  if (!snapshot.seekable) return;
  if (snapshot.status !== "playing" && snapshot.status !== "paused") return;
  scrubbing = true;
  scrubFromMs = snapshot.elapsedMs;
}

/** Moves the shown position by this much from where the drag began. */
export function scrubBy(deltaMs: number): void {
  if (!scrubbing) return;
  const limit = snapshot.durationMs > 0 ? snapshot.durationMs : scrubFromMs + deltaMs;
  // Straight to the finger's place, with no glide.
  set({ elapsedMs: Math.round(Math.max(0, Math.min(scrubFromMs + deltaMs, limit))) }, false);
}

export async function scrubEnd(): Promise<void> {
  if (!scrubbing) return;
  await player?.seekTo(snapshot.elapsedMs / 1000).catch(() => undefined);
  scrubbing = false;
}

/** Keeps a speed for this and the following entries. */
export function setRate(rate: number): void {
  set({ rate, heldRate: undefined });
  player?.setPlaybackRate(rate, "high");
}

/** A speed for as long as a finger holds it; `undefined` goes back to the kept one. */
export function holdRate(rate: number | undefined): void {
  if (rate === snapshot.heldRate) return;
  set({ heldRate: rate });
  player?.setPlaybackRate(rate ?? snapshot.rate, "high");
}

/** Goes back a few seconds in the entry being played, for a quick "what was that?". */
export function rewind(seconds: number): void {
  if (!snapshot.seekable) return;
  if (snapshot.status !== "playing" && snapshot.status !== "paused") return;
  const to = Math.max(0, snapshot.elapsedMs - seconds * 1000);
  void player?.seekTo(to / 1000).catch(() => undefined);
  set({ elapsedMs: to }, false);
}

export function setAutoplay(on: boolean): void {
  SecureStore.setItem(AUTOPLAY_KEY, on ? "on" : "off");
  set({ autoplay: on });
}

export function setAutoplayDays(on: boolean): void {
  SecureStore.setItem(AUTOPLAY_DAYS_KEY, on ? "on" : "off");
  set({ autoplayDays: on });
}

/**
 * On to the next entry as if this one had ended, with the step's pause and sound between them
 * (as the settings have it); from a day's last entry, into the next day, since it was asked for
 * by hand. An entry played for itself has no next.
 */
export function next(): void {
  if (snapshot.status === "idle") return;
  // A new run: an entry still loading from the last press must not start after this one, and
  // the place to go on from was for that entry.
  run += 1;
  startAtMs = 0;
  step?.end();
  holdWhenLoaded = false;
  player?.pause();
  void advance(run, { after: true, byHand: true });
}

/**
 * Goes back, as the key of any player does: a few seconds into an entry, to its start;
 * at its start, to the entry before.
 */
export function previous(): void {
  if (snapshot.status === "idle") return;
  run += 1;
  startAtMs = 0;
  step?.end();
  holdWhenLoaded = false;
  player?.pause();
  const back = index;
  index = Math.max(-1, index - (snapshot.elapsedMs > BACK_RESTARTS_AFTER_MS ? 1 : 2));
  void advance(run, { back });
}
const BACK_RESTARTS_AFTER_MS = 3000;

export function stop(): void {
  run += 1;
  step?.end();
  holdWhenLoaded = false;
  player?.pause();
  tones?.pause();
  queue = [];
  index = -1;
  remember(true); // stopped, or played to the end: nothing to continue
  scrubbing = false;
  player?.clearLockScreenControls();
  if (snapshot.status !== "idle") set({ ...IDLE, ...kept() });
}
