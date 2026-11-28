import { describe, expect, it } from "vitest";

import { problemKey, waitReason } from "./sync";

describe("the Sync place", () => {
  it("says what a problem means", () => {
    expect(problemKey({ code: "offline", status: 0 })).toBe("sync.problem.offlineMac");
    expect(problemKey({ code: "network", status: 0 })).toBe("sync.problem.unreachable");
    expect(problemKey({ code: "storage.full", status: 507 })).toBe("sync.problem.fullMac");
    expect(problemKey({ code: "internal", status: 500 })).toBe("sync.problem.server");
    expect(problemKey({ code: "entry.invalid", status: 400 })).toBe("sync.problem.refusedMac");
  });

  it("says why an entry waits", () => {
    expect(waitReason({ version: 0 }, undefined)).toBe("entry");
    expect(waitReason({ version: 3 }, { state: "pending" })).toBe("audio");
    expect(waitReason({ version: 0 }, { state: "conflict" })).toBe("refused");
  });
});
