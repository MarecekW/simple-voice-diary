// What the window shows: the place in front, the entry the keyboard acts on, the entry in the
// inspector.
import { chromeActions } from "./chrome";
import { createStore } from "./store";

export type Place = "diary" | "trash" | "sync" | "devices" | "admin" | "settings";

interface Ui {
  place: Place;
  /** The entry the keyboard acts on. A click on an entry selects it. */
  selection: string | null;
  /** The entry in the inspector, the column beside the list where an entry is edited. */
  inspected: string | null;
}

export const ui = createStore<Ui>({ place: "diary", selection: null, inspected: null });

export const uiActions = {
  go(place: Place) {
    chromeActions.close();
    // The row the pointer was over is gone with its place.
    chromeActions.clearHover();
    ui.set((s) => ({
      ...s,
      place,
      // The inspector belongs beside a list of entries, not beside the settings.
      inspected: place === "diary" || place === "trash" ? s.inspected : null,
    }));
  },
  /** Opens the inspector on an entry, or closes it with `null`. */
  inspect(entryId: string | null) {
    ui.set((s) => ({ ...s, inspected: entryId, selection: entryId ?? s.selection }));
  },
  /** Selects an entry. An open inspector follows the selection. */
  select(entryId: string) {
    ui.set((s) => ({ ...s, selection: entryId, inspected: s.inspected ? entryId : null }));
  },
  /** Everything back to the start (after signing out). */
  reset() {
    chromeActions.close();
    ui.set({ place: "diary", selection: null, inspected: null });
  },
};
