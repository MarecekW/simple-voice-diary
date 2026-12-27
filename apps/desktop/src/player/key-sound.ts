// The sound of the deck's keys: PLAY, STOP, and a recording saved by hand. An element of its own,
// since the player's second one belongs to the step between entries. It hangs on what the user
// pressed, never on what the player does: that also stops by itself, and when REC is pressed.
import keyTone from "../../../mobile/assets/sounds/key.m4a";
import { appState, recordingOrStarting } from "../lib/app-state";
import { currentSettings } from "../lib/settings";
import { playback, player } from "./state";

let audio: HTMLAudioElement | undefined;

function sound(): void {
  const { transitionSounds, transitionSoundVolume } = currentSettings();
  if (!transitionSounds || recordingOrStarting()) return;
  audio ??= new Audio(keyTone);
  audio.volume = Math.max(0, Math.min(1, transitionSoundVolume));
  audio.currentTime = 0;
  void audio.play().catch(() => undefined);
}

/** PLAY/PAUSE by a key: heard when it plays, not when it pauses. */
export function pressPlayPause(): void {
  const before = player.get().status;
  playback.playPause();
  const after = player.get().status;
  if ((before === "idle" || before === "paused") && after !== before) sound();
}

export function pressStop(): void {
  const before = player.get().status;
  playback.stop();
  if (before !== "idle") sound();
}

/** Once, in the diary window: a recording saved by hand is heard, and an opening microphone hushes. */
export function startKeySound(): void {
  let hint = appState.get()?.hint;
  appState.subscribe(() => {
    if (recordingOrStarting()) audio?.pause();
    const now = appState.get()?.hint;
    if (now === "saved" && hint !== "saved") sound();
    hint = now;
  });
}
