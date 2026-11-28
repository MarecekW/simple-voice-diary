import { describe, expect, it } from "vitest";
import { contrastRatio, tokens } from "./index";

describe("contrastRatio", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 1);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
    expect(contrastRatio("#767676", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });
});

// WCAG AA contrast. Every text-on-background pair the UI uses is listed in
// tokens.json and must reach 4.5:1 in both themes.
describe("token contrast", () => {
  for (const mode of ["light", "dark"] as const) {
    for (const [text, background] of tokens.contrastPairs) {
      it(`${text} on ${background} (${mode}) is at least 4.5:1`, () => {
        const ratio = contrastRatio(tokens.color[mode][text], tokens.color[mode][background]);
        expect(ratio, `${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
