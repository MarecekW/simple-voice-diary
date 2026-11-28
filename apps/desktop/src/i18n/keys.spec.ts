// Every key the views name in a `t("…")` call is in the catalog, on the Mac and off it: a
// missing one would show its key instead of words.
import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("navigator", { userAgent: "test" });
const { catalog } = await import("./resources");

const sources = import.meta.glob<string>(["../**/*.ts", "../**/*.tsx", "!../**/*.spec.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

function read(tree: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        typeof node === "object" && node !== null
          ? (node as Record<string, unknown>)[part]
          : undefined,
      tree,
    );
}

const named = new Set<string>();
for (const text of Object.values(sources)) {
  for (const match of text.matchAll(/\bt\(\s*"([a-zA-Z]+(?:\.[a-zA-Z0-9_]+)+)"/g)) {
    if (match[1] !== undefined) named.add(match[1]);
  }
}

describe("the catalog", () => {
  it("finds keys to check", () => {
    expect(named.size).toBeGreaterThan(20);
  });

  for (const mac of [true, false]) {
    it(`has every key the views name ${mac ? "on the Mac" : "off it"}`, () => {
      const words = catalog(mac);
      const missing = [...named].filter((key) => typeof read(words, key) !== "string");
      expect(missing).toEqual([]);
    });
  }
});
