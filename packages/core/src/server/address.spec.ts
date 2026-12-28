import { describe, expect, it } from "vitest";

import { isPlainHttp, normalizeServerUrl } from "./address";

describe("server address", () => {
  it("adds https when no scheme is typed and drops trailing slashes", () => {
    expect(normalizeServerUrl(" diary.example.com/ ")).toBe("https://diary.example.com");
    expect(normalizeServerUrl("http://192.168.1.20:8080//")).toBe("http://192.168.1.20:8080");
    expect(normalizeServerUrl("HTTPS://Diary.ts.net")).toBe("HTTPS://Diary.ts.net");
    expect(normalizeServerUrl("   ")).toBe("");
  });

  it("recognises an unencrypted address", () => {
    expect(isPlainHttp("http://10.0.2.2:8080")).toBe(true);
    expect(isPlainHttp("https://diary.example.com")).toBe(false);
  });
});
