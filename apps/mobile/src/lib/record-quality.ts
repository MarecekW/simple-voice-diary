// How recordings are made: in the voice quality, or in Hi-Fi until it is switched off
// (the deck's More). A choice of this phone, not of the account: kept on the phone, not synced.
import { useSyncExternalStore } from "react";

import * as SecureStore from "~/lib/secure-store";

export type RecordQuality = "voice" | "hifi";

const KEY = "record-quality";

let quality: RecordQuality = SecureStore.getItem(KEY) === "hifi" ? "hifi" : "voice";
const listeners = new Set<() => void>();

export const recordQuality = (): RecordQuality => quality;
export function subscribeRecordQuality(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const useRecordQuality = (): RecordQuality =>
  useSyncExternalStore(subscribeRecordQuality, recordQuality);

export function setRecordQuality(value: RecordQuality): void {
  if (value === quality) return;
  SecureStore.setItem(KEY, value);
  quality = value;
  for (const listener of listeners) listener();
}
