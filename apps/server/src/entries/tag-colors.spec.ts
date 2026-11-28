import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TagColor } from "./tags.controller.js";

describe("tag colours", () => {
  it("are the tag colours of the design tokens, pale ones first", () => {
    const tokens = JSON.parse(
      readFileSync(new URL("../../../../packages/tokens/tokens.json", import.meta.url), "utf8"),
    ) as { contrastPairs: [string, string][] };
    const named = (textOn: string): string[] =>
      tokens.contrastPairs
        .filter(([text, face]) => text === textOn && face.startsWith("tag"))
        .map(([, face]) => face.charAt(3).toLowerCase() + face.slice(4));
    expect(TagColor.options).toEqual([...named("ink"), ...named("onTagStrong")]);
  });
});
