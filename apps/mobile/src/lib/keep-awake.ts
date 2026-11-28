// Keeps the screen on while a recording runs, when the user asks for it (Settings → App).
// A choice of this phone, not of the account: kept on the phone, not synced. The recording
// itself goes on with the screen off either way (a foreground service on Android, background
// audio on iOS); this is only for someone who wants to watch it.
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as SecureStore from "~/lib/secure-store";

import { getRecordSnapshot, subscribeRecord } from "~/lib/record-controller";

const KEY = "keep-screen-on-recording";
const TAG = "recording";

let on = SecureStore.getItem(KEY) === "on";
let held = false;
const listeners = new Set<() => void>();

export const keepScreenOn = (): boolean => on;
export function subscribeKeepScreenOn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setKeepScreenOn(value: boolean): void {
  if (value === on) return;
  on = value;
  SecureStore.setItem(KEY, value ? "on" : "off");
  for (const listener of listeners) listener();
  follow();
}

/** Holds the screen on exactly while it should be: the setting is on and a recording runs. */
function follow(): void {
  const want = on && getRecordSnapshot().state.phase !== "idle";
  if (want === held) return;
  held = want;
  if (want) void activateKeepAwakeAsync(TAG).catch(() => (held = false));
  else void deactivateKeepAwake(TAG).catch(() => undefined);
}

subscribeRecord(follow);
