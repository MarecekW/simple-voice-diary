// When the keys' sound is heard, and that it never reaches a recording. The audio element is a
// stand-in, and so is what the player does with a press.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AppState } from "../generated/AppState";
import { appState } from "../lib/app-state";
import { pressPlayPause, pressStop, startKeySound } from "./key-sound";
import { playback, player } from "./state";

const audio = { volume: 1, currentTime: 0, play: vi.fn(() => Promise.resolve()), pause: vi.fn() };
const settings = { transitionSounds: true, transitionSoundVolume: 0.5 };
vi.mock("../lib/settings", () => ({ currentSettings: () => settings }));
vi.stubGlobal(
  "Audio",
  vi.fn(function Audio() {
    return audio;
  }),
);

const core = (state: Partial<AppState>) => {
  appState.set({ recording: null, starting: false, hint: "none", ...state } as AppState);
};
const status = (now: "idle" | "playing" | "paused") => {
  player.set((s) => ({ ...s, status: now }));
};

core({});
startKeySound();

beforeEach(() => {
  settings.transitionSounds = true;
  core({});
  status("idle");
  playback.playPause = () => status(player.get().status === "playing" ? "paused" : "playing");
  playback.stop = () => status("idle");
  vi.clearAllMocks();
});

describe("the keys' sound", () => {
  it("is heard on PLAY and STOP, and not on PAUSE", () => {
    pressPlayPause();
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(audio.volume).toBe(0.5);
    pressPlayPause();
    expect(audio.play).toHaveBeenCalledTimes(1);
    pressStop();
    expect(audio.play).toHaveBeenCalledTimes(2);
  });

  it("is not heard when there was nothing to play or to stop", () => {
    playback.playPause = () => undefined;
    pressPlayPause();
    pressStop();
    expect(audio.play).not.toHaveBeenCalled();
  });

  it("is silent when the deck's sounds are off", () => {
    settings.transitionSounds = false;
    pressPlayPause();
    expect(audio.play).not.toHaveBeenCalled();
  });

  it("is heard once for a recording the user saved, and not for one that ended by itself", () => {
    core({ hint: "saved" });
    core({ hint: "saved", syncing: true });
    expect(audio.play).toHaveBeenCalledTimes(1);
    core({ hint: "endedSaved" });
    expect(audio.play).toHaveBeenCalledTimes(1);
  });

  it("stops as the microphone opens, and is not heard for a save after that", () => {
    core({ starting: true });
    expect(audio.pause).toHaveBeenCalled();
    core({ starting: true, hint: "saved" });
    expect(audio.play).not.toHaveBeenCalled();
  });
});
