// The record key's behaviour as a pure state machine, so it can be tested
// without a phone: hold to record, release to save. Sliding to a target lights it; letting
// go there locks (up), discards (left) or saves and opens the entry (right). There is no
// pause: a break is a new entry.

export type RecordPhase = "idle" | "holding" | "locked";

export type RecordState = {
  phase: RecordPhase;
  /** When the current recording started (ms). */
  startedAt: number;
  /** While holding: the finger is on the lock; letting go now locks. */
  lockArmed: boolean;
  /** While holding: the finger is on the trash; letting go now discards. */
  cancelArmed: boolean;
  /** While holding: the finger is on the pencil; letting go now saves and opens the entry. */
  editArmed: boolean;
};

export type RecordEvent =
  | { type: "press"; at: number }
  /** Finger position relative to where the press began. Up is negative `dy`. */
  | { type: "move"; dx: number; dy: number; at: number }
  | { type: "release"; at: number }
  /** The system took the touch away (an incoming call, the notification shade). */
  | { type: "interrupted"; at: number }
  /** A tap on the key while locked; `edit`: the pencil was tapped, to save and name it. */
  | { type: "stop"; at: number; edit?: true }
  /** The Cancel button while locked. */
  | { type: "cancel"; at: number };

/** What the recorder must do in response. */
export type RecordEffect =
  | { type: "start" }
  /**
   * `edit`: let go on the pencil, to name the entry at once; open it after saving.
   * `interrupted`: the system ended the touch, not the user.
   */
  | { type: "save"; durationMs: number; edit?: true; interrupted?: true }
  | { type: "discard"; reason: "tooShort" | "cancelled"; durationMs: number }
  | { type: "lock" };

export const RECORD_GESTURE = {
  /** A hold shorter than this records nothing and shows the "hold to record" hint. */
  minHoldMs: 1000,
  /**
   * One threshold per direction: from here on the target is lit, and
   * letting go while it is lit does what it says. Nothing happens by sliding alone, so a
   * finger that went too far can always come back.
   */
  /** Up this far: the lock is lit. */
  lockReach: 60,
  /** Left this far (without going up): the trash is lit. Right: the pencil. */
  sideReach: 80,
  /** Higher than this, the finger is on its way to the lock, not to a side. */
  sideMaxRise: 40,
  /** Where the targets are drawn, from the middle of the key: a finger lights one a little before it is on it. */
  lockTargetAt: 90,
  sideTargetAt: 115,
} as const;

export const IDLE: RecordState = {
  phase: "idle",
  startedAt: 0,
  lockArmed: false,
  cancelArmed: false,
  editArmed: false,
};

export function recordReducer(
  state: RecordState,
  event: RecordEvent,
): { state: RecordState; effect?: RecordEffect } {
  const elapsed = event.at - state.startedAt;
  switch (state.phase) {
    case "idle":
      if (event.type === "press")
        return {
          state: {
            phase: "holding",
            startedAt: event.at,
            lockArmed: false,
            cancelArmed: false,
            editArmed: false,
          },
          effect: { type: "start" },
        };
      return { state };

    case "holding":
      if (event.type === "move") {
        const rise = -event.dy;
        const level = rise < RECORD_GESTURE.sideMaxRise;
        const editArmed = event.dx >= RECORD_GESTURE.sideReach && level;
        const lockArmed = rise >= RECORD_GESTURE.lockReach;
        const cancelArmed = -event.dx >= RECORD_GESTURE.sideReach && level;
        // A finger reports every small movement, a hundred times a second. Unless a target
        // lights up or goes out, nothing has changed and the state is the very same object,
        // so nothing that watches it is redrawn.
        if (
          editArmed === state.editArmed &&
          lockArmed === state.lockArmed &&
          cancelArmed === state.cancelArmed
        )
          return { state };
        return { state: { ...state, editArmed, lockArmed, cancelArmed } };
      }
      if (event.type === "release") {
        // Let go on a lit target: that target's action, and only now.
        if (state.lockArmed)
          return {
            state: { ...state, phase: "locked", lockArmed: false },
            effect: { type: "lock" },
          };
        if (state.cancelArmed)
          return {
            state: IDLE,
            effect: { type: "discard", reason: "cancelled", durationMs: elapsed },
          };
        if (elapsed < RECORD_GESTURE.minHoldMs)
          return {
            state: IDLE,
            effect: { type: "discard", reason: "tooShort", durationMs: elapsed },
          };
        return {
          state: IDLE,
          effect: {
            type: "save",
            durationMs: elapsed,
            // On the pencil: the entry is opened after saving, to be named.
            ...(state.editArmed ? { edit: true as const } : {}),
          },
        };
      }
      // The touch was taken away by the system: that is not the user cancelling. Keep what was said.
      if (event.type === "interrupted") {
        if (elapsed < RECORD_GESTURE.minHoldMs)
          return {
            state: IDLE,
            effect: { type: "discard", reason: "tooShort", durationMs: elapsed },
          };
        return {
          state: IDLE,
          effect: { type: "save", durationMs: elapsed, interrupted: true },
        };
      }
      return { state };

    case "locked":
      if (event.type === "stop")
        return {
          state: IDLE,
          effect: {
            type: "save",
            durationMs: elapsed,
            ...(event.edit === true ? { edit: true as const } : {}),
          },
        };
      if (event.type === "cancel")
        return {
          state: IDLE,
          effect: { type: "discard", reason: "cancelled", durationMs: elapsed },
        };
      // Lifting the finger after locking, further movement, or a new press: nothing. It is hands-free now.
      return { state };
  }
}
