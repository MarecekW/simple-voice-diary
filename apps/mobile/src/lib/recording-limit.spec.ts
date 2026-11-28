import { describe, expect, it } from "vitest";

import { BYTES_PER_SECOND, recordingLimitSeconds } from "./recording-limit";

describe("recording limit", () => {
  it("stops five minutes before the server's longest recording", () => {
    expect(recordingLimitSeconds(1000, 3600)).toBe(3300);
  });

  it("stops under 95 % of the upload limit when that comes first", () => {
    const seconds = recordingLimitSeconds(10, 8 * 3600);
    expect(seconds * BYTES_PER_SECOND).toBeLessThanOrEqual(10 * 1024 * 1024 * 0.95);
    expect((seconds + 1) * BYTES_PER_SECOND).toBeGreaterThan(10 * 1024 * 1024 * 0.95);
  });

  it("uses the server's defaults until it has said its own", () => {
    // 200 MB at 64 kbps is under eight hours.
    expect(recordingLimitSeconds()).toBe(24_903);
  });

  it("never goes under a minute", () => {
    expect(recordingLimitSeconds(1000, 120)).toBe(60);
  });
});
