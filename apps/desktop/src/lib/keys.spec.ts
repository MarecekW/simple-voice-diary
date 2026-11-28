import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
const { keyFor } = await import("./keys");

const key = (
  k: string,
  mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {},
) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("keyFor", () => {
  it("reads the bare keys", () => {
    expect(keyFor(key(" "), true)).toBe("playPause");
    expect(keyFor(key("ArrowUp"), false)).toBe("up");
    expect(keyFor(key("Enter"), true)).toBe("playSelection");
  });

  it("takes ⌘ on the Mac and Ctrl elsewhere for the entry keys", () => {
    expect(keyFor(key("ArrowRight", { metaKey: true }), true)).toBe("next");
    expect(keyFor(key("ArrowRight", { ctrlKey: true }), false)).toBe("next");
    expect(keyFor(key("ArrowRight", { ctrlKey: true }), true)).toBeNull();
    expect(keyFor(key("Backspace", { metaKey: true }), true)).toBe("deleteSelection");
  });

  it("leaves other combinations alone", () => {
    expect(keyFor(key(" ", { shiftKey: true }), true)).toBeNull();
    expect(keyFor(key("a"), true)).toBeNull();
  });
});
