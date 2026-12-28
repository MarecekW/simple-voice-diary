// The recorder, outside any component: a screen reloading or closing never affects a
// recording. "Never lose a recording" rests on the order of events here: the marker is
// written before recording starts, the entry is committed before the marker is forgotten,
// and the audio record follows the entry. Recovery relies on each step.
import { planRecovery, type CaptureMarker } from "@repo/core";
import {
  AudioModule,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setIsAudioActiveAsync,
  type RecordingOptions,
} from "expo-audio";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "~/lib/secure-store";
import { AppState, Platform } from "react-native";

import {
  act,
  ensureOpen,
  newId,
  readState,
  signOutIfWaiting,
  syncNow,
  watchRecording,
} from "~/lib/engine";
import {
  audioDirectory,
  captureFile,
  setDiaryAudioMode,
  sha256OfFile,
} from "~/lib/engine/audio-files";
import { recordQuality, subscribeRecordQuality, type RecordQuality } from "~/lib/record-quality";
import { BIT_RATE, bytesPerSecond, recordingLimitSeconds } from "~/lib/recording-limit";
import { databaseKey, getSession } from "~/lib/session";
import { withTimeout } from "~/lib/timeout";

import { watchCalls } from "../../modules/phone-calls";

type AudioRecorder = InstanceType<typeof AudioModule.AudioRecorder>;

/**
 * ADTS AAC, mono, 48 kHz, in the document directory: ADTS has no header to finish, so a
 * capture cut off by a crash is still playable up to its last frame.
 */
const optionsFor = (quality: RecordQuality): RecordingOptions => ({
  ...RecordingPresets.HIGH_QUALITY,
  extension: ".aac",
  sampleRate: 48000,
  numberOfChannels: 1,
  bitRate: BIT_RATE[quality],
  directory: "document",
  isMeteringEnabled: true,
  android: {
    outputFormat: "aac_adts",
    audioEncoder: "aac",
    maxFileSize: limitSeconds(quality) * bytesPerSecond(quality),
    // Without the phone's processing for speech, which takes the held notes of an instrument
    // for noise. A phone that has no such source gives its ordinary one.
    ...(quality === "hifi" ? { audioSource: "unprocessed" as const } : {}),
  },
});

/** A minute of audio in either quality, with room to spare. Below this, recording is refused. */
const MIN_FREE_BYTES = 2 * 1024 * 1024;

/**
 * How long this recording may run, from the limits the server gave this device. The
 * recorder stops by itself at it, since a JavaScript timer would not run while the phone
 * sleeps: after this long, and Android's also at a file size.
 */
const limitSeconds = (quality: RecordQuality): number => {
  const session = getSession();
  return recordingLimitSeconds(quality, session?.maxUploadMb, session?.maxRecordingSeconds);
};

// ---- markers
//
// A marker is written before a recording starts and removed once its entry exists. It says
// when the recording began and WHOSE it is: the capture folder is shared by every account
// on the phone, so without the owner a recording could be handed to whoever signs in next.

export type Marker = CaptureMarker;
const MARKERS = "recording-markers";
/** The file being hashed. If the app died doing it, that file is left for the next launch. */
const HASHING = "recording-hashing";

function readMarkers(): Marker[] {
  try {
    const raw = SecureStore.getItem(MARKERS);
    return raw === null ? [] : (JSON.parse(raw) as Marker[]);
  } catch {
    return [];
  }
}
function addMarker(marker: Marker): void {
  const rest = readMarkers().filter((m) => m.entryId !== marker.entryId);
  SecureStore.setItem(MARKERS, JSON.stringify([...rest, marker]));
}
function forgetMarker(entryId: string): void {
  const all = readMarkers();
  const rest = all.filter((m) => m.entryId !== entryId);
  if (rest.length !== all.length) SecureStore.setItem(MARKERS, JSON.stringify(rest));
}

/** The account that is signed in, as the name of its local database. */
const owner = (): string | undefined => {
  const session = getSession();
  return session === null ? undefined : databaseKey(session);
};

// ---- state

export type BeginResult = "started" | "permission" | "storage" | "failed";

let recorder: AudioRecorder | undefined;
/** The entry id the prepared (or running) recorder writes to. */
let preparedId: string | undefined;
/** The quality that recorder was made with: its limits follow this, never the switch as it is now. */
let preparedQuality: RecordQuality = "voice";
let live: Marker | undefined;
let preparing: Promise<void> | undefined;
/** The entry id of a recorder that is being prepared right now. */
let preparingId: string | undefined;
/** A press is being turned into a recording; the prepared recorder must not be let go of now. */
let starting = false;
/** No native call is waited for longer than this: a recorder that hangs is given up on. */
const NATIVE_MS = 8000;

/**
 * Stops the recorder and lets go of it: **a native recorder is used for one recording**.
 * expo-audio's recorder cannot be trusted after a stop (a tap's stop fails and leaves it
 * unusable, and every stop is reported again a moment later, as an error or not). A new
 * one for each recording has no past, and reports from an old one are not listened to.
 */
async function stopRecorder(): Promise<void> {
  const used = recorder;
  recorder = undefined;
  preparedId = undefined;
  unwatchCalls?.();
  unwatchCalls = undefined;
  if (used === undefined) return;
  try {
    await withTimeout(used.stop(), NATIVE_MS);
  } finally {
    try {
      used.release();
    } catch {
      // it was already gone
    }
  }
}
/** The launch-time recovery sweep, while it runs. A new recording waits for it. */
let recovering: Promise<void> | undefined;

const timeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const endedListeners = new Set<(saved: boolean) => void>();
/**
 * Called when a recording ended without the user ending it (the size limit, or the
 * system). `saved` says whether it is in the diary; if not, its file and marker are kept
 * and the next launch recovers it.
 */
export function onRecordingEnded(listener: (saved: boolean) => void): () => void {
  endedListeners.add(listener);
  return () => endedListeners.delete(listener);
}

/** Ends the watch for a call that is picked up during the running recording. */
let unwatchCalls: (() => void) | undefined;

/** A recording that ended by itself and is still being saved: whether it became an entry. */
let ending: Promise<boolean> | undefined;

/** The limit the running recording was started with. */
let longestMs = 0;
/**
 * How long the running recording is, by the clock. The server refuses a length that makes no
 * sense: a clock set back would make it negative, and a phone that slept before it heard of
 * the end would count the sleep, though a recording never runs past its limit.
 */
const lengthNow = (marker: Marker): number =>
  Math.min(Math.max(0, Date.now() - Date.parse(marker.startedAt)), longestMs);

/** The recorder stopped by itself or failed, or a call was picked up. Whatever it captured is kept: what is in the file decides whether there is an entry. */
async function endedByItself(): Promise<boolean> {
  const marker = live;
  live = undefined;
  const durationMs = marker === undefined ? 0 : lengthNow(marker);
  try {
    await stopRecorder();
  } catch {
    // it was already down
  }
  if (marker === undefined) return false; // we stopped it ourselves; `finish` is dealing with it
  let saved = false;
  try {
    saved = await saveCapture(marker, durationMs);
  } catch {
    // The file and its marker stay; the next launch recovers the recording.
  }
  for (const listener of endedListeners) listener(saved);
  ending = undefined;
  void prepare();
  return saved;
}

/** Gets a recorder ready so that a press starts recording without delay. Safe to call often. Never throws. */
export function prepare(): Promise<void> {
  // "Prepared" with no recorder is not prepared: the recorder was let go of meanwhile.
  if (preparedId !== undefined && recorder === undefined) preparedId = undefined;
  if (preparedId !== undefined || live !== undefined) return Promise.resolve();
  preparing ??= (async () => {
    try {
      const permission = await AudioModule.getRecordingPermissionsAsync();
      if (!permission.granted) return;
      await setDiaryAudioMode();
      const quality = recordQuality();
      const options = optionsFor(quality);
      if (recorder === undefined) {
        // The native constructor takes options as they are, and iOS builds its recorder at
        // once: without the `ios` part lifted to the top (what expo-audio's own hook does)
        // it has no AAC format and refuses a `.aac` file. `prepareToRecordAsync` lifts them
        // by itself.
        const native = Platform.OS === "ios" ? { ...options, ...options.ios } : options;
        // eslint-disable-next-line import/namespace -- the class is on the native module object
        const made = new AudioModule.AudioRecorder(native);
        recorder = made;
        made.addListener("recordingStatusUpdate", (status) => {
          if (!status.isFinished && !status.hasError) return;
          // Only the recorder in use, while it is recording, can end a recording by itself
          // (its limit, or a failure). A report from a
          // recorder that has been stopped is the echo of that stop: it is no longer
          // `recorder`, and is not listened to.
          if (recorder !== made || live === undefined) return;
          ending = endedByItself();
        });
      }
      const mine = recorder;
      // The entry id is chosen now and is the file's name, so the file can always be matched to its entry.
      const id = newId();
      // Known before the file exists, so the recovery sweep never takes it for a leftover.
      preparingId = id;
      await withTimeout(mine.prepareToRecordAsync({ ...options, fileName: id }), NATIVE_MS);
      // Let go of while it was being prepared: it is not the recorder any more.
      if (recorder !== mine) return;
      preparedId = id;
      preparedQuality = quality;
    } catch {
      // Not ready. A recorder that failed to prepare (right after a very short capture,
      // for one) stays unusable, so it is let go of: the next call makes a new one instead
      // of failing until the app is restarted.
      dropRecorder();
    } finally {
      preparing = undefined;
      preparingId = undefined;
    }
    // The app may have gone to the background while this was under way; a prepared
    // recorder keeps its microphone service bound, so it is let go of at once.
    if (AppState.currentState === "background") await letGoIfIdle();
  })();
  return preparing;
}

let fitting: Promise<void> | undefined;
/**
 * Gets a recorder ready in the quality chosen now. One prepared in the other quality, or being
 * prepared in it, is let go of first: a prepared recorder cannot be changed.
 */
function prepareAsChosen(): Promise<void> {
  fitting ??= (async () => {
    await prepare();
    while (live === undefined && preparedId !== undefined && preparedQuality !== recordQuality()) {
      await letGo(preparedId);
      await prepare();
    }
  })().finally(() => {
    fitting = undefined;
  });
  return fitting;
}

// Made again as soon as the switch is pressed, so that the next press on REC does not wait.
subscribeRecordQuality(() => {
  if (!starting && (preparedId !== undefined || preparing !== undefined)) void prepareAsChosen();
});

/** Forgets the native recorder, so that the next `prepare` builds a new one. */
function dropRecorder(): void {
  try {
    recorder?.release();
  } catch {
    // it was already gone
  }
  recorder = undefined;
  preparedId = undefined;
}

/** Lets go of a prepared recorder (when the app leaves the foreground) and removes its empty file. */
export async function release(): Promise<void> {
  // A change of quality under way would prepare another one after this.
  await fitting;
  await letGoIfIdle();
}

async function letGoIfIdle(): Promise<void> {
  if (live !== undefined || preparedId === undefined || starting) return;
  await letGo(preparedId);
}

async function letGo(id: string): Promise<void> {
  try {
    await stopRecorder();
  } catch {
    // nothing was recorded; there is nothing to stop
  }
  const file = captureFile(id);
  if (file.exists && file.size === 0) file.delete();
}

export async function begin(): Promise<BeginResult> {
  if (live !== undefined) return "started";
  const account = owner();
  // Nobody is signed in: there is no diary for the recording to go to.
  if (account === undefined) return "failed";
  // Ask only when it has not been granted. Asking shows a system dialog, which sends the app
  // to the background for a moment, and that would let go of the prepared recorder.
  let permission = await AudioModule.getRecordingPermissionsAsync();
  if (!permission.granted) permission = await requestRecordingPermissionsAsync();
  if (!permission.granted) return "permission";
  if (Paths.availableDiskSpace < MIN_FREE_BYTES) return "storage";
  starting = true;
  try {
    // The recovery sweep reads the markers and the folder; it finishes first.
    await recovering;
    await prepareAsChosen();
    // Once more with a new recorder: the first try has just let go of a broken one.
    if (recorder === undefined || preparedId === undefined) await prepareAsChosen();
    if (recorder === undefined || preparedId === undefined) return "failed";
    const marker: Marker = {
      entryId: preparedId,
      startedAt: new Date().toISOString(),
      timeZone: timeZone(),
      owner: account,
    };
    // The marker is written BEFORE recording starts: if the app dies from here on, the next
    // launch knows there is a recording to recover, when it began and whose it is.
    addMarker(marker);
    // iOS: expo-audio switches the audio session off shortly after a player pauses unless
    // something plays or records, and a recorder that is only prepared does not count. One
    // prepared before such a pause would record silence, so the session is switched on
    // here, as close to `record()` as can be.
    if (Platform.OS === "ios") await withTimeout(setIsAudioActiveAsync(true), NATIVE_MS);
    const limit = limitSeconds(preparedQuality);
    longestMs = limit * 1000;
    recorder.record({ forDuration: limit });
    live = marker;
    watchCapture(recorder, Date.now());
    unwatchCalls = watchCalls(() => {
      if (live !== undefined) ending = endedByItself();
    });
    preparedId = undefined;
    return "started";
  } catch {
    live = undefined;
    dropRecorder();
    return "failed";
  } finally {
    starting = false;
  }
}

const CAPTURE_WATCH_MS = 500;
/** How far the captured time may fall behind the clock before the recording is taken as broken off. */
const CAPTURE_GAP_MS = 2000;
/**
 * iOS pauses the recorder for a call, Siri or an alarm and reports nothing; when the
 * interruption ends, expo-audio may resume it. This app has no pause: a recorder that
 * stopped capturing, or whose captured time fell behind the clock (a pause it resumed from
 * while the app was suspended), has ended the recording, and what it captured is saved.
 */
function watchCapture(made: AudioRecorder, since: number): void {
  if (Platform.OS !== "ios") return;
  const timer = setInterval(() => {
    if (recorder !== made || live === undefined) {
      clearInterval(timer);
      return;
    }
    const status = made.getStatus();
    // From `record()`, as expo-audio counts: the marker's time is taken before the session
    // is switched on, which may take a while.
    const behind = Date.now() - since - status.durationMillis;
    // `status.isRecording` is expo-audio's bookkeeping; `made.isRecording` is the system's
    // recorder, which may have stopped while the bookkeeping says otherwise.
    if (!made.isRecording || !status.isRecording || behind > CAPTURE_GAP_MS) {
      clearInterval(timer);
      ending = endedByItself();
    }
  }, CAPTURE_WATCH_MS);
}

/** The input level right now, 0 to 1, for the live waveform. */
export function level(): number {
  if (live === undefined || recorder === undefined) return 0;
  const db = recorder.getStatus().metering ?? -160;
  return Math.min(1, Math.max(0, (db + 55) / 55));
}

/** The recording in progress: its entry id, when it began and in which zone. */
export const liveRecording = (): Marker | undefined => live;
watchRecording(() => live !== undefined);

/** What became of a recording that was ended. */
export type Finished =
  /** There was no recording to end. */
  | "none"
  /** It is in the diary. */
  | "saved"
  /** Nothing was captured (the microphone gave nothing): no entry was made. */
  | "empty"
  | "discarded";

/**
 * Ends the recording. "discard" removes it for good (a tap, or the trash). With "save", a
 * failure to save throws and the recording stays on the phone for the next launch to
 * recover.
 */
export async function finish(how: "save" | "discard"): Promise<Finished> {
  const marker = live;
  if (marker === undefined) {
    // It ended by itself just before: that is what became of it, once it is saved.
    if (ending !== undefined) return (await ending) ? "saved" : "empty";
    return "none";
  }
  live = undefined;
  const durationMs = lengthNow(marker);
  try {
    // Android's recorder throws when a capture is very short or broken. The file is what
    // matters, and its path is known from `prepare`, so the error is not.
    await stopRecorder();
  } catch {
    // See above.
  }
  try {
    if (how === "save") return (await saveCapture(marker, durationMs)) ? "saved" : "empty";
    remove(marker);
    return "discarded";
  } finally {
    void prepare();
    // A sign-out by the server that waited for this recording happens now.
    void signOutIfWaiting();
  }
}

function remove(marker: Marker): void {
  const file = captureFile(marker.entryId);
  if (file.exists) file.delete();
  forgetMarker(marker.entryId);
}

/** SHA-256 of a capture file, noting which file is being read in case the app dies doing it. */
async function hashOf(entryId: string): Promise<string> {
  SecureStore.setItem(HASHING, entryId);
  const hash = await sha256OfFile(captureFile(entryId));
  await SecureStore.deleteItemAsync(HASHING);
  return hash;
}

/**
 * Turns a finished capture file into an entry with audio, and says whether there was
 * anything to make an entry of. Used by a normal stop and by recovery. Throws, leaving the
 * file and its marker in place, when the diary it belongs to is not the one that is open.
 */
async function saveCapture(marker: Marker, durationMs: number): Promise<boolean> {
  const file = captureFile(marker.entryId);
  if (!file.exists || file.size === 0) {
    forgetMarker(marker.entryId);
    return false;
  }
  if (marker.owner !== owner() || !(await ensureOpen())) throw new Error("its diary is not open");
  // 1. The entry. Once this is committed the recording is part of the diary.
  await act({
    action: "createEntry",
    entry: {
      id: marker.entryId,
      pinnedAt: marker.startedAt,
      pinnedTz: marker.timeZone,
      recordedAt: marker.startedAt,
      recordedTz: marker.timeZone,
    },
  });
  forgetMarker(marker.entryId);
  // 2. Its audio record. If the app dies between 1 and 2, recovery finds an entry with a
  //    file but no audio record and finishes the job.
  await act({
    action: "audioRecorded",
    entryId: marker.entryId,
    sha256: await hashOf(marker.entryId),
    durationMs,
  });
  void syncNow();
  return true;
}

/**
 * Runs at every launch and sign-in. Finishes whatever an interruption left half-done for
 * the account that is signed in (the rules are `planRecovery` in packages/core). It never
 * deletes audio and never takes in a recording that is not this account's. A recovered
 * entry is an ordinary entry: nothing is written into it and nothing is said about it.
 */
export function recover(): Promise<void> {
  recovering ??= sweep().finally(() => {
    recovering = undefined;
  });
  return recovering;
}

async function sweep(): Promise<void> {
  const account = owner();
  const directory = audioDirectory();
  const state = await readState();
  if (account === undefined || state === undefined || !directory.exists) return;

  // A file whose hashing the last launch did not survive is left alone this time, so a
  // file too big to hash cannot stop the app from starting every time.
  const unsafe = SecureStore.getItem(HASHING);
  if (unsafe !== null) await SecureStore.deleteItemAsync(HASHING);

  const busy = new Set<string>();
  for (const id of [preparedId, preparingId, live?.entryId, unsafe]) if (id != null) busy.add(id);
  const steps = planRecovery({
    files: directory
      .list()
      .filter((item): item is File => item instanceof File && item.name.endsWith(".aac"))
      .map((file) => ({
        entryId: file.name.slice(0, -4),
        size: file.size,
        modifiedAt: file.lastModified ?? undefined,
      })),
    markers: readMarkers(),
    owner: account,
    entries: new Map(state.entries.map((e) => [e.id, e.recordedAt])),
    audioIds: new Set(state.audio.map((a) => a.entryId)),
    busy,
  });

  let changed = false;
  for (const step of steps) {
    // Things move while the sweep runs: a recorder is prepared, a recording starts.
    const id = step.kind === "adopt" ? step.marker.entryId : step.entryId;
    if (id === preparedId || id === preparingId || id === live?.entryId) continue;
    try {
      if (step.kind === "removeEmpty") {
        const file = captureFile(id);
        if (file.exists && file.size === 0) file.delete();
      } else if (step.kind === "forgetMarker") {
        forgetMarker(id);
      } else if (step.kind === "adopt") {
        // Asked again, in case it was saved in the meantime.
        const now = await readState();
        if (now?.entries.some((e) => e.id === id) !== true) {
          await saveCapture(step.marker, step.estimatedMs);
          changed = true;
        }
      } else {
        await act({
          action: "audioRecorded",
          entryId: id,
          sha256: await hashOf(id),
          durationMs: step.estimatedMs,
        });
        changed = true;
      }
    } catch {
      // This one stays as it is for the next launch; the others are still looked at.
    }
  }
  if (changed) void syncNow();
}
