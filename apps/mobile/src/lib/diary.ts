import type { LocalState, ServerAudio, UserSettings } from "@repo/core";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import {
  readServerAudio,
  readSettings,
  readState,
  subscribeDiary,
  syncStatus,
  type SyncStatus,
} from "~/lib/engine";
import { CLIENT_VERSION } from "~/lib/api";
import { applySettings } from "~/lib/player";
import { appUpdate, type AppUpdate } from "~/lib/release";
import { withPending } from "~/lib/settings";
import { applyTheme } from "~/lib/theme";
import { getSession, subscribeSession, type Session } from "~/lib/session";

/** The signed-in session, re-rendering when it changes. */
export function useSession(): Session | null {
  return useSyncExternalStore(subscribeSession, getSession);
}

/** The local diary, with what the server has measured of each entry's audio beside it. */
export type Diary = LocalState & {
  serverAudio: Record<string, ServerAudio>;
  settings: UserSettings;
};

/** Resolves once the views show what the local database has now. */
export async function readDiaryAgain(client: QueryClient): Promise<void> {
  await client.invalidateQueries({ queryKey: ["diary"] });
  // The views are told in a turn of their own after a read has ended. And one that a newer read
  // overtakes ends at once, without its data: then that one is waited for.
  const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  await turn();
  while (client.isFetching({ queryKey: ["diary"] }) > 0) {
    await client.refetchQueries({ queryKey: ["diary"] }, { cancelRefetch: false });
    await turn();
  }
}

/** The local diary. The database is the source of truth; the engine says when it changed. */
export function useDiary(): Diary | undefined {
  const client = useQueryClient();
  const session = useSession();
  useEffect(() => {
    // The engine announces every write; a sync makes many in a row. One re-read covers them.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeDiary(() => {
      pending ??= setTimeout(() => {
        pending = undefined;
        void client.invalidateQueries({ queryKey: ["diary"] });
      }, 30);
    });
    return () => {
      clearTimeout(pending);
      unsubscribe();
    };
  }, [client]);
  return (
    useQuery({
      queryKey: ["diary", session?.userId ?? "", session?.instanceId ?? ""],
      queryFn: async (): Promise<Diary | null> => {
        const state = await readState();
        if (state === undefined) return null;
        // With what was chosen on this phone and not yet confirmed by the server.
        const settings = withPending(await readSettings());
        // The player is outside React; it is told what the user chose.
        applySettings(settings);
        applyTheme(settings.theme);
        return { ...state, serverAudio: await readServerAudio(), settings };
      },
      staleTime: Infinity,
    }).data ?? undefined
  );
}

/**
 * How long an entry's recording is: from the recording made on this device, or else from
 * the server's measurement (an entry recorded on another device).
 */
export function lengthOf(diary: Diary | undefined, entryId: string): number | undefined {
  return (
    diary?.audio.find((a) => a.entryId === entryId)?.durationMs ??
    diary?.serverAudio[entryId]?.durationMs
  );
}

let status: SyncStatus = syncStatus();
/** The status as it is now; the same object as long as nothing in it changed. */
function currentStatus(): SyncStatus {
  const next = syncStatus();
  const keys = Object.keys(next) as (keyof SyncStatus)[];
  if (keys.some((key) => next[key] !== status[key])) status = next;
  return status;
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeDiary, currentStatus);
}

/** Whether this app should be updated, as the last sync found it. */
export function useAppUpdate(): AppUpdate | undefined {
  const { server, outdated } = useSyncStatus();
  return appUpdate(server?.version ?? "", CLIENT_VERSION, outdated);
}
