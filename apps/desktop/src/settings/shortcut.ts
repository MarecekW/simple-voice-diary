// The global hotkey: a pressed combination as the shortcut plugin reads it
// ("Command+Shift+KeyR"), and as the settings show it (⇧⌘R on the Mac, Ctrl+Shift+R elsewhere).

export interface Pressed {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const KEY =
  /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Arrow(Up|Down|Left|Right)|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/;

/**
 * The shortcut a key press makes, or `null` for one that cannot be a hotkey: a modifier on
 * its own, or a plain key (it would be taken from every app it is typed in). A function key
 * may stand alone; any other needs Control, Option/Alt or Command/Super, Shift alone is not
 * enough.
 */
export function shortcutOf(pressed: Pressed, mac: boolean): string | null {
  if (!KEY.test(pressed.code)) return null;
  const functionKey = /^F\d/.test(pressed.code);
  if (!functionKey && !pressed.metaKey && !pressed.ctrlKey && !pressed.altKey) return null;
  const parts: string[] = [];
  if (pressed.ctrlKey) parts.push("Control");
  if (pressed.altKey) parts.push("Alt");
  if (pressed.shiftKey) parts.push("Shift");
  if (pressed.metaKey) parts.push(mac ? "Command" : "Super");
  parts.push(pressed.code);
  return parts.join("+");
}

const ARROWS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};
const SIGNS: Record<string, string> = {
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
};

function keyLabel(code: string): string {
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return ARROWS[code] ?? SIGNS[code] ?? code;
}

/** How a shortcut is written: the Mac's signs in its order, or words joined by "+". */
export function shortcutLabel(shortcut: string, mac: boolean): string {
  const parts = shortcut.split("+");
  const key = keyLabel(parts.at(-1) ?? "");
  const has = (name: string) => parts.includes(name);
  if (mac) {
    return [
      has("Control") ? "⌃" : "",
      has("Alt") ? "⌥" : "",
      has("Shift") ? "⇧" : "",
      has("Command") ? "⌘" : "",
      key,
    ].join("");
  }
  return [
    has("Control") ? "Ctrl" : null,
    has("Alt") ? "Alt" : null,
    has("Shift") ? "Shift" : null,
    has("Super") ? "Super" : null,
    key,
  ]
    .filter((part) => part !== null)
    .join("+");
}
