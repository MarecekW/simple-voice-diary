import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { normalizeTagName, tagDisplayName } from "./tag-names";

const file = fileURLToPath(new URL("../../../../spec/rules/tag-names.json", import.meta.url));
const { cases } = JSON.parse(readFileSync(file, "utf8")) as {
  cases: { input: string; normalized: string; display: string }[];
};

describe("tag names (spec/rules/tag-names.json)", () => {
  it.each(cases)("$input", ({ input, normalized, display }) => {
    expect(normalizeTagName(input)).toBe(normalized);
    expect(tagDisplayName(input)).toBe(display);
  });
});
