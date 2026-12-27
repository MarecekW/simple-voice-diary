// When the keys' sound is heard, and that it never reaches a recording. The audio player is a
// stand-in.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as KeySoundModule from "./key-sound";

const audio = {
  volume: 1,
  playing: false,
  play: vi.fn(() => (audio.playing = true)),
  pause: vi.fn(() => (audio.playing = false)),
  seekTo: vi.fn(async () => undefined),
};
const prefs = { transitionSounds: true, transitionSoundVolume: 0.5 };
let modeSet: () => void = () => undefined;

vi.mock("expo-audio", () => ({ createAudioPlayer: () => audio }));
vi.mock("~/lib/player", () => ({ soundPrefs: () => prefs }));
vi.mock("~/lib/step-sounds", () => ({ KEY_SOUND: 4 }));
vi.mock("~/lib/engine/audio-files", () => ({
  setDiaryAudioMode: () => new Promise<void>((resolve) => (modeSet = resolve)),
}));

let keys: typeof KeySoundModule;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

beforeEach(async () => {
  vi.clearAllMocks();
  audio.playing = false;
  prefs.transitionSounds = true;
  vi.resetModules();
  keys = await import("./key-sound");
});

describe("the keys' sound", () => {
  it("is heard at the chosen volume", async () => {
    keys.keySound();
    modeSet();
    await settle();
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(audio.volume).toBe(0.5);
  });

  it("is silent when the deck's sounds are off", async () => {
    prefs.transitionSounds = false;
    keys.keySound();
    modeSet();
    await settle();
    expect(audio.play).not.toHaveBeenCalled();
  });

  it("stops when the microphone is about to open", async () => {
    keys.keySound();
    modeSet();
    await settle();
    keys.hushKeySound();
    expect(audio.pause).toHaveBeenCalledTimes(1);
  });

  it("is left alone when it has ended: a pause would switch the audio session off", async () => {
    keys.keySound();
    modeSet();
    await settle();
    audio.playing = false;
    keys.hushKeySound();
    expect(audio.pause).not.toHaveBeenCalled();
  });

  it("is not heard late, when it was still being readied as REC was pressed", async () => {
    keys.keySound();
    keys.hushKeySound();
    modeSet();
    await settle();
    expect(audio.play).not.toHaveBeenCalled();
  });
});
