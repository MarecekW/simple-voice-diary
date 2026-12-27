// The sound of the deck's keys: PLAY, STOP, and a recording saved by hand. A player of its own:
// the one for the step between entries times that step by its sound. It hangs on what the user
// pressed, never on what the player does, which also stops by itself and when REC is pressed.
import { createAudioPlayer, type AudioPlayer } from "expo-audio";

import { setDiaryAudioMode } from "~/lib/engine/audio-files";
import { soundPrefs } from "~/lib/player";
import { KEY_SOUND } from "~/lib/step-sounds";

let audio: AudioPlayer | undefined;
/** Changes with every press and hush, so a sound still being readied is not heard late. */
let turn = 0;

export function keySound(): void {
  const { transitionSounds, transitionSoundVolume } = soundPrefs();
  if (!transitionSounds) return;
  turn += 1;
  void sound(turn, transitionSoundVolume).catch(() => undefined);
}

async function sound(mine: number, volume: number): Promise<void> {
  await setDiaryAudioMode();
  if (mine !== turn) return;
  audio ??= createAudioPlayer(KEY_SOUND);
  audio.volume = volume;
  await audio.seekTo(0);
  if (mine === turn) audio.play();
}

/** Before the microphone opens: nothing plays into a recording. */
export function hushKeySound(): void {
  turn += 1;
  // Only one that sounds: on iOS every pause switches the audio session off a moment later, and
  // that moment could be when recording begins.
  if (audio?.playing === true) audio.pause();
}
