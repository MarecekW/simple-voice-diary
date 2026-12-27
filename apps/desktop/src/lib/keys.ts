// The keys of the diary window that are no menu's: Space, the arrows, Return, Escape, ⌘⌫. They
// stand aside while a field is typed in, so a space typed into a name is a space.
import { newestFirst, placeEntry } from "@repo/core";

import type { Entry } from "../generated/Entry";
import { endTyping } from "../inspector/inline-edit";
import { player, playback } from "../player/state";
import { appState, diaryNow } from "./app-state";
import { chromeActions } from "./chrome";
import { core } from "./ipc";
import { foundNow } from "./search";
import { ui, uiActions } from "./ui";

export type Key =
  | "playPause"
  | "back15"
  | "forward15"
  | "previous"
  | "next"
  | "stop"
  | "up"
  | "down"
  | "playSelection"
  | "inspect"
  | "deleteSelection"
  | "escape";

/** The entries of the place in front, in the order they are listed. */
function listed(): Entry[] {
  const { entries } = diaryNow();
  switch (ui.get().place) {
    case "diary":
      return (foundNow() ?? entries)
        .filter((e) => e.deletedAt === null)
        .map((e) => placeEntry(e, Date.now()))
        .sort(newestFirst)
        .map((placed) => placed.entry);
    case "trash":
      return entries
        .filter((e) => e.deletedAt !== null)
        .sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? ""));
    default:
      return [];
  }
}

function moveSelection(step: number) {
  const list = listed();
  const first = list[0];
  if (!first) return;
  const index = list.findIndex((e) => e.id === ui.get().selection);
  if (index < 0) {
    uiActions.select(first.id);
    return;
  }
  const next = list[Math.min(list.length - 1, Math.max(0, index + step))];
  if (next) uiActions.select(next.id);
}

/** The entry to select when this one goes: the one after it, else the one before. */
function neighbour(entryId: string): string | null {
  const list = listed();
  const index = list.findIndex((e) => e.id === entryId);
  if (index < 0) return null;
  return list[index + 1]?.id ?? list[index - 1]?.id ?? null;
}

/** Escape closes what is in front: a menu, a dialog, then the inspector. */
function escape(): boolean {
  if (chromeActions.closeFront()) return true;
  if (ui.get().inspected === null) return false;
  uiActions.inspect(null);
  return true;
}

/** The keys that act on the selected entry. Without one they mean nothing. */
function act(key: Key): boolean {
  const { selection, inspected, place } = ui.get();
  if (selection === null) return false;
  switch (key) {
    case "playSelection":
      playback.playFromStart(selection);
      return true;
    case "inspect":
      uiActions.inspect(inspected === selection ? null : selection);
      return true;
    case "deleteSelection": {
      // Only from the diary: in Recently deleted there is nothing further to delete to.
      if (place !== "diary") return false;
      const after = neighbour(selection);
      if (player.get().entryId === selection) playback.stop();
      void core.deleteEntry(selection);
      ui.set((s) => ({ ...s, selection: after, inspected: s.inspected === null ? null : after }));
      return true;
    }
    default:
      return false;
  }
}

/** Does what the key means; says whether it meant anything. */
export function press(key: Key): boolean {
  const account = appState.get()?.account;
  if (!account || account.mustChangePassword) return false;
  if (key === "escape") return escape();
  // A menu or a dialog in front: the keys are not the diary's.
  if (chromeActions.isCovering()) return false;
  switch (key) {
    case "up":
      moveSelection(-1);
      return true;
    case "down":
      moveSelection(1);
      return true;
    case "playSelection":
    case "inspect":
    case "deleteSelection":
      return act(key);
    case "playPause":
      playback.playPause();
      return true;
    case "back15":
      playback.rewind(15);
      return true;
    case "forward15":
      playback.forward(15);
      return true;
    case "previous":
      playback.previous();
      return true;
    case "next":
      playback.next();
      return true;
    case "stop":
      playback.stop();
      return true;
  }
}

const BARE: Record<string, Key> = {
  " ": "playPause",
  ArrowLeft: "back15",
  ArrowRight: "forward15",
  ArrowUp: "up",
  ArrowDown: "down",
  Enter: "playSelection",
};
/** With ⌘ on the Mac, Ctrl elsewhere. */
const COMMAND: Record<string, Key> = {
  ArrowLeft: "previous",
  ArrowRight: "next",
  Backspace: "deleteSelection",
};
/** Holding an arrow goes on; holding Space, Return or Delete does its thing once. */
const REPEATS = new Set<Key>(["back15", "forward15", "up", "down"]);

/** A field, a date being set, a shortcut being recorded: the keys are theirs. */
function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export function keyFor(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  mac: boolean,
): Key | null {
  const command = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  if (event.altKey || event.shiftKey || other) return null;
  return (command ? COMMAND[event.key] : BARE[event.key]) ?? null;
}

export function listenToKeys(mac: boolean): () => void {
  // Whether Tab is what brought the keyboard to where it is. Not `:focus-visible`: Chromium says
  // that of a button clicked with the mouse too, from the next key on, and Space would press it
  // again instead of playing. The outline follows the same mark.
  const page = document.documentElement;
  const reachedByTab = (is: boolean) => page.toggleAttribute("data-by-tab", is);
  const pointed = () => reachedByTab(false);
  const handle = (event: KeyboardEvent) => {
    if (event.key === "Tab") reachedByTab(true);
    const typingNow = isTyping(event.target);
    if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // What is in front goes first: a menu, a dialog, then the field, then the inspector.
      if (chromeActions.closeFront()) {
        event.preventDefault();
        return;
      }
      if (typingNow) {
        // A name or a note typed in place is saved; any other field just loses the focus.
        endTyping();
        (event.target as HTMLElement).blur();
        event.preventDefault();
        return;
      }
      if (press("escape")) event.preventDefault();
      return;
    }
    if (typingNow) return;
    const key = keyFor(event, mac);
    if (key === null) return;
    // From here on Return is for the entry the arrows are on.
    if (key === "up" || key === "down") reachedByTab(false);
    // A button reached with Tab is pressed with Space and Return, as everywhere.
    if (
      (event.key === " " || event.key === "Enter") &&
      event.target instanceof HTMLButtonElement &&
      page.hasAttribute("data-by-tab")
    )
      return;
    if (event.repeat && !REPEATS.has(key)) {
      event.preventDefault();
      return;
    }
    if (press(key)) event.preventDefault();
  };
  window.addEventListener("keydown", handle);
  window.addEventListener("mousedown", pointed, { capture: true });
  return () => {
    window.removeEventListener("keydown", handle);
    window.removeEventListener("mousedown", pointed, { capture: true });
  };
}
