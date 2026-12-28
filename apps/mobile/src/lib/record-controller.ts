// The record key's state, outside any component like the recorder itself: the pure gesture
// machine from @repo/core, wired to the recorder, haptics and a hint for the user.
import {
  IDLE,
  RECORD_GESTURE,
  recordReducer,
  type RecordEffect,
  type RecordEvent,
  type RecordState,
} from "@repo/core";

import { tendCache } from "~/lib/cache";
import { onBeforeSignOut } from "~/lib/engine";
import { done, gone, thump, tick } from "~/lib/haptics";
import {
  pause as pausePlayback,
  playsOn,
  resume as resumePlayback,
  stop as stopPlayback,
} from "~/lib/player";
import {
  begin,
  finish,
  liveRecording,
  onRecordingEnded,
  prepare,
  release,
  type Marker,
} from "~/lib/recorder";

export type RecordHint =
  | "hint"
  | "recording"
  | "locked"
  | "saved"
  | "endedSaved"
  | "tooShort"
  | "cancelled"
  | "permissionDenied"
  | "lowStorage"
  | "failed";

export type RecordSnapshot = {
  state: RecordState;
  hint: RecordHint;
  /** When the microphone really started (ms). Unset while the key is down but nothing is captured yet. */
  liveSince: number | undefined;
  /**
   * The entry being recorded, so the list can show it before it exists. It stays until the
   * recording has been saved or thrown away, which is a moment after the key goes idle.
   */
  liveEntry: Marker | undefined;
};

/** Opens an entry to be named. The diary screen says how; the recorder knows no screens. */
let openEntry: ((entryId: string) => void) | undefined;
export function setOpenEntry(provider: typeof openEntry): void {
  openEntry = provider;
}
let snapshot: RecordSnapshot = {
  state: IDLE,
  hint: "hint",
  liveSince: undefined,
  liveEntry: undefined,
};
const listeners = new Set<() => void>();
/** Recorder calls run one after another, so a quick release never overtakes its own start. */
let queue: Promise<unknown> = Promise.resolve();

/** A message about what just happened stays this long, then the bar is quiet again. */
const MESSAGE_MS = 4000;
let messageTimer: ReturnType<typeof setTimeout> | undefined;

function set(next: Partial<RecordSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  if (snapshot.state.phase === "idle" && snapshot.liveSince !== undefined)
    snapshot = { ...snapshot, liveSince: undefined };
  if (next.hint !== undefined) {
    clearTimeout(messageTimer);
    const passing = !["hint", "recording", "locked"].includes(next.hint);
    // "Not allowed" stays longer: it is the way to the setting, and has to be found.
    if (passing)
      messageTimer = setTimeout(
        () => set({ hint: "hint" }),
        next.hint === "permissionDenied" ? MESSAGE_MS * 3 : MESSAGE_MS,
      );
  }
  for (const listener of listeners) listener();
}

export const getRecordSnapshot = (): RecordSnapshot => snapshot;
export function subscribeRecord(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Playback that a press interrupted; it goes on if the press turns out to be a mere tap. */
let interruptedPlayback = false;

async function perform(effect: RecordEffect): Promise<void> {
  if (effect.type === "start") {
    // Recording and playing never run together. A press only holds playback back; whether
    // it ends is decided by what the press becomes.
    interruptedPlayback = playsOn();
    if (interruptedPlayback) pausePlayback();
    // What the last press left on the display is over, so that one which comes to nothing
    // says so itself. A failure stays: this press may be over before it is seen.
    if (!["failed", "permissionDenied", "lowStorage"].includes(snapshot.hint))
      set({ hint: "hint" });
    const result = await begin();
    if (result === "started") {
      if (snapshot.state.phase === "idle") {
        // The finger went up before the microphone was on (a tap, or a slow start such as
        // the first-ever permission dialog). Nothing was said into it: let it go at once.
        // The effect queued by that release then finds nothing to end, and says so.
        await finish("discard");
        return;
      }
      thump();
      set({
        liveSince: Date.now(),
        liveEntry: liveRecording(),
        hint: snapshot.state.phase === "locked" ? "locked" : "recording",
      });
      return;
    }
    // It could not start: put the key back and say why.
    set({
      state: IDLE,
      hint:
        result === "permission"
          ? "permissionDenied"
          : result === "storage"
            ? "lowStorage"
            : "failed",
    });
    resumeInterrupted();
  } else if (effect.type === "lock") {
    // Only if the recording really is running locked: a start that failed has already said why.
    if (snapshot.state.phase !== "locked") return;
    thump();
    set({ hint: "locked" });
  } else if (effect.type === "save") {
    const entryId = liveRecording()?.entryId;
    // Only a recording that became an entry is "saved": with nothing captured (a blocked
    // microphone) there is no entry to open or to announce.
    const saved = (await finish("save")) === "saved";
    // Slid to the right: the entry is opened at once, to give it a name and tags.
    if (saved && effect.edit === true && entryId !== undefined) openEntry?.(entryId);
    set({ liveEntry: undefined });
    if (saved) {
      // Counted at once as audio on the phone, not at the next sync: it plays, and can be
      // shared, without the server.
      void tendCache();
      // A real recording replaces whatever was playing.
      interruptedPlayback = false;
      stopPlayback();
      done();
      set({ hint: "saved" });
    } else {
      // The key was held, but the microphone never came on in time. Unless the failed
      // start has already said why, say that nothing was recorded.
      if (snapshot.hint === "hint" || snapshot.hint === "recording" || snapshot.hint === "locked")
        set({ hint: "failed" });
      resumeInterrupted();
    }
  } else {
    // Discarded means gone: there is no way back.
    const was = await finish("discard");
    set({ liveEntry: undefined });
    if (was === "discarded" && effect.reason === "cancelled") gone();
    if (snapshot.hint === "hint" || snapshot.hint === "recording" || snapshot.hint === "locked")
      set({ hint: effect.reason });
    // A tap does nothing: what was playing goes on. A cancelled recording was
    // a real one, and playback stays stopped.
    if (effect.reason === "tooShort") resumeInterrupted();
    else {
      interruptedPlayback = false;
      stopPlayback();
    }
  }
}

function resumeInterrupted(): void {
  if (interruptedPlayback) resumePlayback();
  interruptedPlayback = false;
}

function dispatch(event: RecordEvent): void {
  const before = snapshot.state;
  const next = recordReducer(before, event);
  if (next.state !== before) {
    // A target lit up under the finger: felt, as well as seen.
    if (
      next.state.phase === "holding" &&
      ((next.state.lockArmed && !before.lockArmed) ||
        (next.state.cancelArmed && !before.cancelArmed) ||
        (next.state.editArmed && !before.editArmed))
    )
      tick();
    set({ state: next.state });
  }
  const effect = next.effect;
  if (effect !== undefined)
    queue = queue
      .then(() => perform(effect))
      // Saving failed: the file and its marker are still on the phone for the next launch.
      .catch(() => set({ state: IDLE, hint: "failed", liveEntry: undefined }));
}

/** A finger went down on the key: a press, or, while locked, the tap that stops and saves. */
export const keyDown = (): void =>
  dispatch({ type: snapshot.state.phase === "locked" ? "stop" : "press", at: Date.now() });
export const keyMove = (dx: number, dy: number): void =>
  dispatch({ type: "move", dx, dy, at: Date.now() });
export const keyUp = (completed: boolean): void =>
  dispatch({ type: completed ? "release" : "interrupted", at: Date.now() });
/** Starts a hands-free recording at once, as if the key had been held and slid up to the lock. */
export function startLocked(): void {
  if (snapshot.state.phase !== "idle") return;
  const at = Date.now();
  dispatch({ type: "press", at });
  dispatch({ type: "move", dx: 0, dy: -RECORD_GESTURE.lockReach, at });
  dispatch({ type: "release", at });
}
/** The pencil on a locked recording: stop, save, and open the entry to name it. */
export const stopAndName = (): void => dispatch({ type: "stop", at: Date.now(), edit: true });
export const cancelRecording = (): void => dispatch({ type: "cancel", at: Date.now() });

// The recorder stopped by itself (its limit, a failure, or an interruption on iOS):
// the key goes back to idle and says whether the recording was saved.
onRecordingEnded((saved) => {
  if (saved) void tendCache();
  set({ state: IDLE, hint: saved ? "endedSaved" : "failed", liveEntry: undefined });
});

/**
 * Ends a recording in progress and saves it, and puts the key back. Used before a sign-out:
 * after it there is no diary for the recording to go to, and no key on screen to stop it.
 */
async function saveRecordingNow(): Promise<void> {
  await queue;
  try {
    await finish("save");
  } finally {
    set({ state: IDLE, hint: "hint", liveEntry: undefined });
    // `finish` has begun preparing the next recorder. Nobody will be signed in to use it, and
    // a prepared recorder keeps its microphone service bound: it is waited for and let go of.
    await prepare();
    await release();
  }
}
onBeforeSignOut(saveRecordingNow);
