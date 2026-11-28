import { describe, expect, it, vi } from "vitest";

vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "0.1.0" } } }));
vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItem: () => null,
  setItem: () => undefined,
  deleteItemAsync: async () => undefined,
}));

const { isPlainHttp, normalizeServerUrl } = await import("./api");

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
