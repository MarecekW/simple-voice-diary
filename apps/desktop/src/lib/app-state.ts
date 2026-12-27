// What the core says about itself (`AppState`), kept current by its `state` event, and the
// diary's records, read again whenever it says `changed`.
import { QueryClient, useQuery } from "@tanstack/react-query";

import type { AppState } from "../generated/AppState";
import type { DiaryData } from "../generated/DiaryData";
import { core, events } from "./ipc";
import { createStore, useStore } from "./store";

export const appState = createStore<AppState | null>(null);

/**
 * Recording and playing never run together: nothing plays into an open microphone, or into one
 * that is being opened.
 */
export function recordingOrStarting(): boolean {
  const state = appState.get();
  return state !== null && (state.recording !== null || state.starting);
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false } },
});

const DIARY = ["diary"] as const;

/** Resolves once what the core has now is what the views show. */
export async function readDiaryAgain(): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: DIARY });
  // The views are told in a turn of their own after a read has ended. And one that a newer read
  // overtakes ends at once, without its data: then that one is waited for.
  const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
  await turn();
  while (queryClient.isFetching({ queryKey: DIARY }) > 0) {
    await queryClient.refetchQueries({ queryKey: DIARY }, { cancelRefetch: false });
    await turn();
  }
}

/** Starts listening; resolves once the first state is in, so the first frame is right. */
export async function connectToCore(): Promise<void> {
  await events.state((state) => appState.set(state));
  await events.changed(() => void readDiaryAgain());
  appState.set(await core.appState());
}

export function useAppState<S>(select: (state: AppState) => S): S {
  return useStore(appState, (state) => {
    if (state === null) throw new Error("the core's state is read before it arrived");
    return select(state);
  });
}

/** Nothing recorded, and the settings an account starts with (from the core). */
function empty(): DiaryData {
  const settings = appState.get()?.defaultSettings;
  if (!settings) throw new Error("the core's state is read before it arrived");
  return { entries: [], tags: [], audio: [], outbox: [], serverAudio: {}, settings };
}

/** The diary's records as last read, for code outside a view (the player). */
export function diaryNow(): DiaryData {
  return queryClient.getQueryData<DiaryData | null>(DIARY) ?? empty();
}

/** The diary's records; empty while nobody is signed in. */
export function useDiary(): DiaryData {
  const { data } = useQuery({ queryKey: DIARY, queryFn: () => core.diaryData() });
  return data ?? empty();
}
