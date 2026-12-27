// Looking for entries in the diary: what is asked for, and which entries that leaves. The list,
// the keyboard and PLAY all ask here, so they always mean the same entries.
import {
  foundQueue,
  isSearching,
  NO_SEARCH,
  searchEntries,
  searchLabel,
  type SearchQuery,
} from "@repo/core";
import { useMemo } from "react";

import type { Entry } from "../generated/Entry";
import { appState, diaryNow, recordingOrStarting, useDiary } from "./app-state";
import { chromeActions } from "./chrome";
import { useStore } from "./store";
import { ui, uiActions } from "./ui";

type Asking = Pick<ReturnType<typeof ui.get>, "place" | "search" | "inspected">;

/**
 * The entries the diary lists, or null while nothing is looked for or another place is in front.
 * An entry open in the inspector stays although what is typed there no longer matches: it must
 * not go from under the hands that edit it.
 */
function foundIn(entries: readonly Entry[], asking: Asking): Entry[] | null {
  const { place, search, inspected } = asking;
  if (place !== "diary" || !isSearching(search)) return null;
  const matching = new Set(searchEntries(entries, search));
  return entries.filter((e) => matching.has(e) || (e.id === inspected && e.deletedAt === null));
}

export const foundNow = (): Entry[] | null => foundIn(diaryNow().entries, ui.get());

export function useFound(): Entry[] | null {
  const { entries } = useDiary();
  const asking = useStore(ui, (s) => ({
    place: s.place,
    search: s.search,
    inspected: s.inspected,
  }));
  return useMemo(() => foundIn(entries, asking), [entries, asking]);
}

/** What PLAY plays of the entries found, and what the display calls it; from one entry on. */
export function foundToPlay(entryId?: string): { ids: string[]; source: string } | null {
  const found = foundNow();
  if (found === null) return null;
  const { tags } = diaryNow();
  return {
    ids: foundQueue(found, Date.now(), entryId),
    source: searchLabel(
      ui.get().search,
      (name) => tags.find((tag) => tag.name === name)?.displayName ?? name,
    ),
  };
}

export const searchActions = {
  /** Looks for this. What is selected or edited is let go when it is not among what is found. */
  look(search: SearchQuery) {
    if (recordingOrStarting()) return;
    const found = isSearching(search)
      ? new Set(searchEntries(diaryNow().entries, search).map((e) => e.id))
      : null;
    const kept = (id: string | null) => (id !== null && (found?.has(id) ?? true) ? id : null);
    ui.set((s) => ({
      ...s,
      search,
      selection: kept(s.selection),
      inspected: kept(s.inspected),
    }));
  },
  /** Find: the diary, its field, and the tags under it. Not while something is recorded. */
  open() {
    if (recordingOrStarting()) return;
    if (ui.get().place !== "diary") uiActions.go("diary");
    chromeActions.dropSearch(true);
  },
  /** A recording is seen in the diary, not hidden behind a search. */
  close() {
    chromeActions.dropSearch(false);
    if (ui.get().search !== NO_SEARCH) ui.set((s) => ({ ...s, search: NO_SEARCH }));
  },
};

// A recording started from anywhere (the hotkey, the tray) closes the search.
appState.subscribe(() => {
  if (recordingOrStarting()) searchActions.close();
});
