// The menu of an entry in the diary, the same behind its three dots and under the right mouse
// button.
import { audioFileBase, localParts } from "@repo/core";
import { save } from "@tauri-apps/plugin-dialog";
import type { TFunction } from "i18next";
import { Check, FileDown, Pencil, Share, Trash2 } from "lucide-react";

import type { AppState } from "../generated/AppState";
import type { Entry } from "../generated/Entry";
import type { RowMenu } from "../lib/chrome";
import { chrome, type MenuAction } from "../lib/chrome";
import { formatDay } from "../lib/dates";
import { core } from "../lib/ipc";
import { ui, uiActions } from "../lib/ui";
import { playback, player } from "../player/state";

/** Offline, a recording that is not on this computer cannot be had: shown, and dim. */
export function isAway(state: AppState, entryId: string): boolean {
  return state.reach !== "ok" && !state.cache.playable.includes(entryId);
}

/**
 * Asks where to save the entry's audio, with its name filled in, and writes it there. The
 * core fetches the stored copy first if need be, and says in a toast when it cannot.
 */
async function saveAudio(entry: Entry): Promise<void> {
  const ending = await core.prepareAudio(entry.id);
  if (ending === null) return;
  const target = await save({
    defaultPath: `${audioFileBase(entry)}.${ending}`,
    filters: [{ name: ending, extensions: [ending] }],
  });
  if (target !== null) await core.saveAudio(entry.id, target);
}

/**
 * Opens the system's share picker for the entry's audio where the entry's menu stood (the
 * Mac only: Windows and Linux save it instead).
 */
async function shareAudio(entry: Entry): Promise<void> {
  const ending = await core.prepareAudio(entry.id);
  if (ending === null) return;
  const point = chrome.get().lastMenuPoint ?? {
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
  };
  await core.shareAudio(entry.id, `${audioFileBase(entry)}.${ending}`, point.x, point.y);
}

export function entryMenu(entry: Entry, state: AppState, t: TFunction): RowMenu {
  const parts = localParts(entry.pinnedAt, entry.pinnedTz);
  const away = isAway(state, entry.id);
  return {
    id: entry.id,
    title: entry.title ?? t("day.untitled"),
    subtitle: `${formatDay(parts.date)} · ${parts.time}`,
    actions: [
      ...(state.platform === "macos"
        ? [
            {
              id: "share",
              label: t("entry.shareMac"),
              icon: <Share />,
              tone: "share",
              isOff: away,
              run: () => void shareAudio(entry),
            } satisfies MenuAction,
          ]
        : []),
      {
        id: "save",
        label: t("entry.saveAudioMac"),
        icon: <FileDown />,
        tone: "save",
        isOff: away,
        run: () => void saveAudio(entry),
      },
      {
        id: "edit",
        label: t("entry.edit"),
        icon: <Pencil />,
        tone: "info",
        run: () => {
          uiActions.inspect(entry.id);
        },
      },
      // Deleted entries stay in Recently deleted for a month: that is the undo.
      {
        id: "delete",
        label: t("entry.deleteShort"),
        icon: <Trash2 />,
        tone: "danger",
        again: { label: t("entry.deleteAgain"), icon: <Check /> },
        run: () => {
          if (ui.get().inspected === entry.id) uiActions.inspect(null);
          // An entry that is being played stops when it is deleted.
          if (player.get().entryId === entry.id) playback.stop();
          void core.deleteEntry(entry.id);
        },
      },
    ],
  };
}
