import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("navigator", { userAgent: "test" });
const { catalog, overlay } = await import("./resources");

describe("overlay", () => {
  it("keeps the phone's keys and replaces only those the desktop names", () => {
    expect(overlay({ a: { b: "phone", c: "kept" } }, { a: { b: "desktop" } })).toEqual({
      a: { b: "desktop", c: "kept" },
    });
  });
});

describe("catalog", () => {
  const read = (tree: unknown, key: string): unknown =>
    key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], tree);

  it("says Mac on the Mac and computer elsewhere", () => {
    expect(read(catalog(true), "menu.kept.titleMac")).toBe("Kept on this Mac");
    expect(read(catalog(false), "menu.kept.titleMac")).toBe("Kept on this computer");
  });

  it("has the desktop's own words and keeps the phone's", () => {
    expect(read(catalog(true), "record.microphoneSilent")).toMatch(/microphone/);
    expect(read(catalog(true), "app.name")).toBe("Simple Voice Diary");
    expect(read(catalog(true), "pc")).toBeUndefined();
  });
});
