import { describe, expect, it } from "vitest";

import { formatSize } from "./sizes";

describe("formatSize", () => {
  it("writes decimal units with one decimal under 100", () => {
    expect(formatSize(0)).toBe("0 B");
    expect(formatSize(999)).toBe("999 B");
    expect(formatSize(1000)).toBe("1.0 kB");
    expect(formatSize(1_500_000)).toBe("1.5 MB");
    expect(formatSize(99_960_000)).toBe("100 MB");
    expect(formatSize(512_000_000)).toBe("512 MB");
    expect(formatSize(999_999_999)).toBe("1.0 GB");
    expect(formatSize(2_500_000_000)).toBe("2.5 GB");
    expect(formatSize(5e15)).toBe("5000 TB");
  });
});
