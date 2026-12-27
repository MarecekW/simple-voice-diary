import { describe, expect, it } from "vitest";

import { formatDay, formatTime } from "./dates";
import { clock, formatRate } from "./format";

describe("formats", () => {
  it("writes a local date as that day, whatever the zone", () => {
    expect(formatDay("2026-11-27")).toMatch(/27/);
    expect(formatDay("not a date")).toBe("not a date");
  });

  it("writes the time of day in 24 hours, whatever the locale", () => {
    expect(formatTime(new Date(2026, 11, 27, 16, 25).getTime())).toBe("16:25");
    expect(formatTime(new Date(2026, 11, 27, 0, 5).getTime())).toBe("00:05");
  });

  it("writes speeds and gaps without a needless decimal", () => {
    expect(formatRate(1)).toBe("1");
    expect(formatRate(1.25)).toBe("1.25");
    expect(formatRate(0.5)).toBe("0.5");
  });
});

describe("clock", () => {
  it("counts in hundredths, as a tape deck", () => {
    expect(clock(0)).toBe("00:00.00");
    expect(clock(61.237)).toBe("01:01.23");
    expect(clock(-3)).toBe("00:00.00");
  });
});
