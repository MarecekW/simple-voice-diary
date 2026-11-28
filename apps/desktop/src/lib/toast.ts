// What could not be done, said for a moment at the top of the window. Only a failed action is a
// toast: state (recording, playing, offline, sync) is the display's, and success says nothing.
// The core's failures arrive in its state (`failure`), each with an id of its own.
import i18n from "i18next";

import type { Failure } from "../generated/Failure";
import { appState } from "./app-state";
import { createStore } from "./store";

export interface Toast {
  id: number;
  title: string;
  message?: string;
}

/** One toast at a time: a new one takes the place of the one before. */
export const toasts = createStore<Toast | null>(null);

let lastId = 0;

export const toast = {
  error: (title: string, message?: string) => {
    lastId += 1;
    toasts.set({ id: lastId, title, message });
  },
  dismiss: (id: number) => {
    toasts.set((now) => (now?.id === id ? null : now));
  },
};

const t = (key: string) => i18n.t(key);

/** The core's failures in words: a title, and a line on what to do. */
const SAID: Record<Failure, () => [string, string]> = {
  edit: () => [t("failed.edit"), t("errors.generic")],
  delete: () => [t("failed.delete"), t("errors.generic")],
  restore: () => [t("failed.restore"), t("errors.generic")],
  resend: () => [t("failed.resend"), t("errors.generic")],
  tagColor: () => [t("failed.tagColour"), t("errors.notDone")],
  settings: () => [t("failed.setting"), t("errors.notDone")],
  name: () => [t("failed.name"), t("errors.notDone")],
  notKept: () => [t("toast.notKeptMac"), t("toast.notKeptNoteMac")],
  sessionKept: () => [t("toast.sessionKept"), t("connect.sessionKeptMac")],
  audioUnfetched: () => [t("toast.audio"), t("console.missed.failed")],
  audioNotHere: () => [t("toast.audio"), t("entry.audioNotOnMac")],
  share: () => [t("failed.share"), t("errors.generic")],
  saveAudio: () => [t("failed.save"), t("errors.generic")],
};

/** Says each failure the core reports from now on; one from before the window opened is old. */
export function followFailures(): () => void {
  let seen = appState.get()?.failure?.id ?? 0;
  return appState.subscribe(() => {
    const failure = appState.get()?.failure;
    if (!failure || failure.id === seen) return;
    seen = failure.id;
    const [title, message] = SAID[failure.what]();
    toast.error(title, message);
  });
}
