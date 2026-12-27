import {
  createPaints,
  normalizeTagName,
  syncSince,
  type PALE_TAG_COLORS,
  type STRONG_TAG_COLORS,
} from "@repo/core";
import type { QueryClient } from "@tanstack/react-query";

import { apiFor, attempt } from "~/lib/api";
import { readState, subscribeDiary, syncAtOnce, syncHistory, syncStatus } from "~/lib/engine";
import { readDiaryAgain } from "~/lib/diary";
import { getSession, type Session } from "~/lib/session";

export type TagColor = (typeof PALE_TAG_COLORS)[number] | (typeof STRONG_TAG_COLORS)[number];

/** A sync begun from now on, after the one that may be running. */
async function sync(through: boolean): Promise<void> {
  const done = syncSince(Date.now(), through, syncHistory, subscribeDiary);
  if (syncStatus().syncing) {
    const stop = subscribeDiary(() => {
      if (syncStatus().syncing) return;
      stop();
      void syncAtOnce();
    });
  } else void syncAtOnce();
  await done;
}

/** A tag's colour belongs to the tag, not the entry, and the server keeps it. */
export function tagPaints(
  client: QueryClient,
  session: Session | null,
  onFailed: (code: string) => void,
) {
  return createPaints<TagColor | null>({
    send: async (name, color) => {
      const state = await readState();
      // The server colours only a tag it has: one just added goes there first.
      const isNew = state?.outbox.some(
        (item) =>
          item.parked !== true && item.tagsAdd?.some((tag) => normalizeTagName(tag) === name),
      );
      if (isNew === true) await sync(false);
      // Signed out or in as somebody else meanwhile: it is not that account's tag.
      if (session === null || getSession()?.token !== session.token) return false;
      const result = await attempt((signal) =>
        apiFor(session.serverUrl).POST("/api/v1/tags/color", { body: { name, color }, signal }),
      );
      if (!result.ok) onFailed(result.code);
      return result.ok;
    },
    synced: async () => {
      await sync(true);
      await readDiaryAgain(client);
    },
  });
}
