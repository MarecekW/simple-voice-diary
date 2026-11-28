import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { retryWaitMs } from "./backoff";

const file = fileURLToPath(new URL("../../../../spec/rules/backoff.json", import.meta.url));
const { cases } = JSON.parse(readFileSync(file, "utf8")) as {
  cases: { failures: number; waitMs: number }[];
};

describe("waiting for a server that cannot be reached (spec/rules/backoff.json)", () => {
  it.each(cases)("after $failures failures: $waitMs ms", ({ failures, waitMs }) => {
    expect(retryWaitMs(failures)).toBe(waitMs);
  });
});
