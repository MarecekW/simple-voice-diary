import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { PALE_TAG_COLORS, STRONG_TAG_COLORS, cardColor, isStrongTagColor } from "./colors";

describe("tag colours", () => {
  it("takes light text on the strong ones only", () => {
    for (const color of STRONG_TAG_COLORS) expect(isStrongTagColor(color)).toBe(true);
    for (const color of PALE_TAG_COLORS) expect(isStrongTagColor(color)).toBe(false);
    expect(isStrongTagColor(null)).toBe(false);
    expect(isStrongTagColor(undefined)).toBe(false);
  });

  it("give the card the first tag's that has one", () => {
    const card = (...colors: (string | null)[]) => cardColor(colors.map((color) => ({ color })));
    expect(card()).toBeNull();
    expect(card(null, null)).toBeNull();
    expect(card(null, "ocean", "sage")).toBe("ocean");
    expect(card("a newer version's", "sage")).toBe("sage");
    expect(card("a newer version's")).toBeNull();
  });

  it("are the design tokens' tag colours, pale or strong by the text the tokens put on them", () => {
    const tokens = JSON.parse(
      readFileSync(new URL("../../../tokens/tokens.json", import.meta.url), "utf8"),
    ) as { contrastPairs: [string, string][] };
    const named = (textOn: string): string[] =>
      tokens.contrastPairs
        .filter(([text, face]) => text === textOn && face.startsWith("tag"))
        .map(([, face]) => face.charAt(3).toLowerCase() + face.slice(4));
    expect(PALE_TAG_COLORS).toEqual(named("ink"));
    expect(STRONG_TAG_COLORS).toEqual(named("onTagStrong"));
  });
});
