import { describe, expect, it } from "vitest";

import type { UserSettings } from "../generated/UserSettings";
import { stillPending } from "./settings";

const pulled: UserSettings = {
  transitionSounds: true,
  transitionSoundVolume: 0.5,
  loudnessMatching: true,
  playbackGapMs: 1000,
  theme: "system",
};

describe("stillPending", () => {
  it("keeps a change until the pulled settings carry it", () => {
    expect(stillPending({ theme: "dark" }, pulled)).toEqual({ theme: "dark" });
    expect(stillPending({ theme: "dark" }, { ...pulled, theme: "dark" })).toEqual({});
    expect(stillPending({ theme: "dark", playbackGapMs: 1000 }, pulled)).toEqual({ theme: "dark" });
  });
});
