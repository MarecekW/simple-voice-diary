import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { audioFileBase } from "./file-names.js";

const file = fileURLToPath(new URL("../../../../spec/rules/file-names.json", import.meta.url));
const { cases } = JSON.parse(readFileSync(file, "utf8")) as {
  cases: { title: string | null; pinnedAt: string; pinnedTz: string; base: string }[];
};

describe("audio file names (spec/rules/file-names.json)", () => {
  it.each(cases)("$base", ({ base, ...entry }) => {
    expect(audioFileBase(entry)).toBe(base);
  });
});
