import { describe, expect, it } from "vitest";

import { bytesPerSecond, recordingLimitSeconds } from "./recording-limit";

describe("recording limit", () => {
  it("stops five minutes before the server's longest recording", () => {
    expect(recordingLimitSeconds("voice", 1000, 3600)).toBe(3300);
  });

  it.each(["voice", "hifi"] as const)("stops %s under 95 %% of the upload limit", (quality) => {
    const seconds = recordingLimitSeconds(quality, 10, 8 * 3600);
    expect(seconds * bytesPerSecond(quality)).toBeLessThanOrEqual(10 * 1024 * 1024 * 0.95);
    expect((seconds + 1) * bytesPerSecond(quality)).toBeGreaterThan(10 * 1024 * 1024 * 0.95);
  });

  it("uses the server's defaults until it has said its own", () => {
    // 200 MB at 64 kbps is under eight hours.
    expect(recordingLimitSeconds("voice")).toBe(24_903);
    expect(recordingLimitSeconds("hifi")).toBe(8_301);
  });

  it("never goes under a minute", () => {
    expect(recordingLimitSeconds("voice", 1000, 120)).toBe(60);
  });
});
