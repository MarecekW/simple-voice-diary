import { describe, expect, it } from "vitest";

import { shownPosition } from "./web-output";

describe("the position shown", () => {
  it("does not run ahead of the sound at the start", () => {
    // What WebKit said 0.3 s after a press, when 0.02 s had been played.
    expect(shownPosition(0, 0.104)).toBeLessThan(0.02);
    expect(shownPosition(5, 5.104)).toBeLessThan(5.02);
  });

  it("only ever goes forward, and is exact once the sound runs", () => {
    let before = 5;
    for (let ms = 0; ms <= 2000; ms += 10) {
      const shown = shownPosition(5, 5 + ms / 1000);
      expect(shown).toBeGreaterThanOrEqual(before);
      expect(shown).toBeLessThanOrEqual(5 + ms / 1000);
      before = shown;
    }
    expect(shownPosition(5, 5.8)).toBe(5.8);
    expect(shownPosition(5, 7)).toBe(7);
  });
});
