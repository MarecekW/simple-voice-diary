// What a player does between and around entries, the same on the phone and the desktop:
// louder entries come down to a common level and nothing is turned up (a player's volume
// tops out at 1); the pause between two entries is the user's setting, longer between days,
// and never shorter than the deck's sound when the sound is on.

/** Entries louder than this are turned down to it. */
export const TARGET_LUFS = -20;
/** How long the deck's sounds last: the step between entries, and between days. */
export const STEP_SOUND_MS = { entry: 800, day: 1750 } as const;
/** How much longer the pause is when the next entry is of another day. */
export const DAY_EXTRA_MS = 600;

export type StepKind = "entry" | "day";

/** What the user chose for playback (synced through the server). */
export type PlaybackPrefs = {
  transitionSounds: boolean;
  transitionSoundVolume: number;
  loudnessMatching: boolean;
  playbackGapMs: number;
};

/** Player volume for an entry: louder ones come down to the target, quieter ones are left. */
export function gainFor(loudnessLufs: number | null, loudnessMatching: boolean): number {
  return loudnessLufs === null || !loudnessMatching
    ? 1
    : Math.min(1, 10 ** ((TARGET_LUFS - loudnessLufs) / 20));
}

/** How long the step between two entries lasts, in milliseconds. */
export function stepMs(kind: StepKind, prefs: PlaybackPrefs): number {
  return Math.max(
    // The floor is the sound's length, so only where a sound is played.
    prefs.transitionSounds ? STEP_SOUND_MS[kind] : 0,
    prefs.playbackGapMs + (kind === "day" ? DAY_EXTRA_MS : 0),
  );
}
