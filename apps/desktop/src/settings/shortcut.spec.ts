import { describe, expect, it } from "vitest";

import { type Pressed, shortcutLabel, shortcutOf } from "./shortcut";

const press = (code: string, held: Partial<Pressed> = {}): Pressed => ({
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...held,
});

describe("shortcutOf", () => {
  it("writes what the shortcut plugin reads, modifiers first", () => {
    expect(shortcutOf(press("KeyR", { metaKey: true, shiftKey: true }), true)).toBe(
      "Shift+Command+KeyR",
    );
    expect(shortcutOf(press("KeyR", { metaKey: true }), false)).toBe("Super+KeyR");
    expect(shortcutOf(press("Digit5", { ctrlKey: true, altKey: true }), false)).toBe(
      "Control+Alt+Digit5",
    );
  });

  it("refuses a plain key, Shift alone, and a modifier on its own", () => {
    expect(shortcutOf(press("KeyR"), true)).toBeNull();
    expect(shortcutOf(press("KeyR", { shiftKey: true }), true)).toBeNull();
    expect(shortcutOf(press("ShiftLeft", { shiftKey: true }), true)).toBeNull();
    expect(shortcutOf(press("Enter", { metaKey: true }), true)).toBeNull();
  });

  it("lets a function key stand alone", () => {
    expect(shortcutOf(press("F13"), false)).toBe("F13");
  });
});

describe("shortcutLabel", () => {
  it("uses the Mac's signs in the Mac's order", () => {
    expect(shortcutLabel("Shift+Command+KeyR", true)).toBe("⇧⌘R");
    expect(shortcutLabel("Control+Alt+ArrowUp", true)).toBe("⌃⌥↑");
  });

  it("uses words elsewhere", () => {
    expect(shortcutLabel("Control+Shift+KeyR", false)).toBe("Ctrl+Shift+R");
    expect(shortcutLabel("F13", false)).toBe("F13");
  });
});
