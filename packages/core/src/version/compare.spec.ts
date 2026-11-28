import { describe, expect, it } from "vitest";

import { compareVersions } from "./compare";

describe("compareVersions", () => {
  it("orders by major, then minor, then patch, as numbers", () => {
    expect(compareVersions("0.1.0", "0.1.0")).toBe(0);
    expect(compareVersions("0.2.0", "0.10.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0);
    expect(compareVersions("0.1.1", "0.1.0")).toBeGreaterThan(0);
  });
});
