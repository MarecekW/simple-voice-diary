// Debug builds only: `--page <name>` opens a place (diary, trash, sync, devices, admin, settings),
// the newest entry in the inspector (`entry`), its row menu (`menu`), a tag looked for and played
// (`search`), a name being looked for with the tags out (`find`), the panel (`panel`) or a dialog
// (`dialog`), for looking at it without clicking: a script cannot click the app.
import { invoke } from "@tauri-apps/api/core";

import type { DiaryData } from "../generated/DiaryData";
import type { Entry } from "../generated/Entry";
import { queryClient } from "../lib/app-state";
import { type Place, uiActions } from "../lib/ui";

const PLACES: readonly string[] = ["diary", "trash", "sync", "devices", "admin", "settings"];

/** Pages that need more than the place: each view that offers one registers it here. */
export const debugPages = new Map<string, () => void>();

// The newest entry of the diary in the inspector.
debugPages.set("entry", () => {
  const data = queryClient.getQueryData<DiaryData | null>(["diary"]);
  const newest = data?.entries
    .filter((e) => e.deletedAt === null)
    .reduce<Entry | null>((a, e) => (a === null || e.pinnedAt > a.pinnedAt ? e : a), null);
  if (newest) uiActions.inspect(newest.id);
});

// The windows beside the diary cannot be opened by a script: shown as they would be.
debugPages.set("panel", () => void invoke("debug_show", { label: "panel" }));

export async function openDebugPage(): Promise<void> {
  const page = await invoke<string | null>("debug_page");
  if (page === null) return;
  // A moment for the diary to be read first.
  setTimeout(() => {
    if (PLACES.includes(page)) uiActions.go(page as Place);
    else debugPages.get(page)?.();
  }, 1500);
}
