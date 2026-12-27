// What lies over the window for a moment: the menu of a row, opened where it was asked for,
// and a dialog in the middle. One of each at most; the root draws them (`ChromeOverlay`).
import type { ReactNode } from "react";

import { createStore } from "./store";

export type Tone = "plain" | "ok" | "warn" | "info" | "share" | "save" | "danger";

/** One thing that can be done with a row. Its colour is what kind of thing it is. */
export interface MenuAction {
  id: string;
  label: string;
  icon: ReactNode;
  tone?: Tone;
  /** There, but not to be done now: shown dim, and a click does nothing. */
  isOff?: boolean;
  /** Asked for twice: the first click fills the row in its colour and says this, the second
   * does it. The filled row's words are white on red: for a danger action only. */
  again?: { label: string; icon: ReactNode };
  run: () => void;
}

export interface RowMenu {
  id: string;
  title: string;
  subtitle?: string;
  width?: number;
  actions: MenuAction[];
}

interface OpenMenu {
  menu: RowMenu;
  x: number;
  y: number;
}

export interface Dialog {
  id: number;
  title: string;
  subtitle?: string;
  content: ReactNode;
}

interface Hover {
  id: string;
  x: number;
  y: number;
  menu: () => RowMenu;
}

interface ChromeState {
  menu: OpenMenu | null;
  dialog: Dialog | null;
  /** Where the last menu stood: what its action opens stands there too. */
  lastMenuPoint: { x: number; y: number } | null;
  /** The tags to look for are dropped down over the diary, under its field. */
  isSearchDropped: boolean;
  /** Counts how often the search was asked for: each time its field takes the keyboard. */
  searchAsked: number;
}

export const chrome = createStore<ChromeState>({
  menu: null,
  dialog: null,
  lastMenuPoint: null,
  isSearchDropped: false,
  searchAsked: 0,
});

/** The row under the pointer and its menu, for the right mouse button. */
let hover: Hover | null = null;
let nextDialog = 0;

export const chromeActions = {
  open(menu: RowMenu, x: number, y: number) {
    chrome.set((s) => ({ ...s, menu: { menu, x, y }, lastMenuPoint: { x, y } }));
  },
  show(title: string, content: ReactNode, subtitle?: string) {
    nextDialog += 1;
    chrome.set((s) => ({ ...s, menu: null, dialog: { id: nextDialog, title, subtitle, content } }));
  },
  closeMenu() {
    chrome.set((s) => ({ ...s, menu: null }));
  },
  closeDialog() {
    chrome.set((s) => ({ ...s, dialog: null }));
  },
  dropSearch(isSearchDropped: boolean) {
    if (isSearchDropped)
      chrome.set((s) => ({ ...s, isSearchDropped, searchAsked: s.searchAsked + 1 }));
    else if (chrome.get().isSearchDropped) chrome.set((s) => ({ ...s, isSearchDropped }));
  },
  close() {
    chrome.set((s) => ({ ...s, menu: null, dialog: null, isSearchDropped: false }));
  },
  /** Escape: closes what is in front: the menu, the dialog, the tags to look for. Says whether there was any. */
  closeFront(): boolean {
    const { menu, dialog, isSearchDropped } = chrome.get();
    if (menu) {
      chromeActions.closeMenu();
      return true;
    }
    if (dialog) {
      chromeActions.closeDialog();
      return true;
    }
    if (isSearchDropped) {
      chromeActions.dropSearch(false);
      return true;
    }
    return false;
  },
  isCovering: () => chrome.get().menu !== null || chrome.get().dialog !== null,
  setHover(next: Hover | null, id?: string) {
    if (next) hover = next;
    else if (hover?.id === id) hover = null;
  },
  clearHover() {
    hover = null;
  },
  /** A right-click: the menu of the row under the pointer, at the pointer. */
  openHovered(x: number, y: number): boolean {
    if (chrome.get().dialog || !hover) return false;
    if (Math.abs(hover.x - x) >= 3 || Math.abs(hover.y - y) >= 3) return false;
    const menu = hover.menu();
    if (menu.actions.length === 0) return false;
    chromeActions.open(menu, hover.x, hover.y);
    return true;
  },
};
