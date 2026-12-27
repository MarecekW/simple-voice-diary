import { createPaints, normalizeTagName, syncSince } from "@repo/core";

import type { Account } from "../generated/Account";
import { appState, readDiaryAgain } from "./app-state";
import { core } from "./ipc";

/** A sync begun from now on: one asked for while another runs follows it. */
async function sync(through: boolean): Promise<void> {
  const done = syncSince(
    Date.now(),
    through,
    () => (appState.get()?.history ?? []).map((run) => ({ at: run.atMs, ok: run.ok })),
    appState.subscribe,
  );
  await core.syncNow();
  await done;
}

/** A tag's colour belongs to the tag, not the entry, and the server keeps it. */
export function tagPaints(account: Account) {
  return createPaints<string | null>({
    send: async (name, color) => {
      const diary = await core.diaryData();
      // The server colours only a tag it has: one just added goes there first.
      const isNew = diary?.outbox.some(
        (item) =>
          item.parked !== true && item.tagsAdd?.some((tag) => normalizeTagName(tag) === name),
      );
      if (isNew === true) await sync(false);
      // Signed out or in as somebody else meanwhile: it is not that account's tag.
      const now = appState.get()?.account;
      if (now?.serverUrl !== account.serverUrl || now.username !== account.username) return false;
      return core.setTagColor(name, color);
    },
    synced: async () => {
      await sync(true);
      await readDiaryAgain();
    },
  });
}
