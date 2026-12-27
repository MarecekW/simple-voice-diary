import { describe, expect, it, vi } from "vitest";

import type { AppState } from "../generated/AppState";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
const { appState } = await import("./app-state");
const { playback } = await import("../player/state");
const { keyFor, listenToKeys } = await import("./keys");
const { markTab } = await import("./by-tab");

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

describe("a button that has the keyboard", () => {
  class FakeElement extends EventTarget {}
  const button = new FakeElement();
  const marks = new Set<string>();
  const page = {
    toggleAttribute: (name: string, on: boolean) => (on ? marks.add(name) : marks.delete(name)),
    hasAttribute: (name: string) => marks.has(name),
  };
  const windowStub = new EventTarget();
  vi.stubGlobal("window", windowStub);
  vi.stubGlobal("document", { documentElement: page });
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("HTMLButtonElement", FakeElement);
  for (const field of ["HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement"])
    vi.stubGlobal(field, class extends FakeElement {});
  appState.set({
    account: { mustChangePassword: false },
    defaultSettings: {},
  } as unknown as AppState);
  vi.spyOn(playback, "playPause").mockReturnValue(undefined);
  markTab();
  listenToKeys(true);
  /** Whether the app took the key for itself, so that the button is not pressed. */
  const taken = (k: string) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), key(k), {
      repeat: false,
    });
    Object.defineProperty(event, "target", { value: button });
    windowStub.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("is pressed with Space only when Tab brought the keyboard there, not a click", () => {
    windowStub.dispatchEvent(new Event("mousedown"));
    expect(taken(" ")).toBe(true);
    taken("Tab");
    expect(taken(" ")).toBe(false);
    expect(taken("Enter")).toBe(false);
    windowStub.dispatchEvent(new Event("mousedown"));
    expect(taken(" ")).toBe(true);
  });

  it("gives Return back to the entry once the arrows move", () => {
    taken("Tab");
    taken("ArrowDown");
    expect(marks.size).toBe(0);
  });
});
