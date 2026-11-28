import { describe, expect, it } from "vitest";

import { gainFor, stepMs } from "./step";

const prefs = {
  transitionSounds: true,
  transitionSoundVolume: 0.5,
  loudnessMatching: true,
  playbackGapMs: 1000,
};

describe("gainFor", () => {
  it("turns a loud entry down to the target and never turns one up", () => {
    expect(gainFor(-10, true)).toBeCloseTo(10 ** (-10 / 20));
    expect(gainFor(-30, true)).toBe(1);
    expect(gainFor(-20, true)).toBe(1);
  });

  it("leaves the volume alone without a measurement or with matching off", () => {
    expect(gainFor(null, true)).toBe(1);
    expect(gainFor(-5, false)).toBe(1);
  });
});

describe("stepMs", () => {
  it("is the user's pause, longer between days", () => {
    expect(stepMs("entry", prefs)).toBe(1000);
    expect(stepMs("day", prefs)).toBe(1750);
    expect(stepMs("day", { ...prefs, playbackGapMs: 2000 })).toBe(2600);
  });

  it("is never shorter than the sound while the sound is on", () => {
    expect(stepMs("entry", { ...prefs, playbackGapMs: 0 })).toBe(800);
    expect(stepMs("entry", { ...prefs, playbackGapMs: 0, transitionSounds: false })).toBe(0);
  });
});
