import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { isPlainHttp, normalizeServerUrl } from "./address";

const file = fileURLToPath(new URL("../../../../spec/rules/server-address.json", import.meta.url));
const { cases } = JSON.parse(readFileSync(file, "utf8")) as {
  cases: { typed: string; address: string | null }[];
};

describe("server address (spec/rules/server-address.json)", () => {
  it.each(cases)("reads $typed", ({ typed, address }) => {
    expect(normalizeServerUrl(typed)).toBe(address ?? "");
  });

  it("recognises an unencrypted address", () => {
    expect(isPlainHttp("http://10.0.2.2:8080")).toBe(true);
    expect(isPlainHttp("https://diary.example.com")).toBe(false);
  });
});
