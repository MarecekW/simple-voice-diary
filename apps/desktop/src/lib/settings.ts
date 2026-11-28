// The account's synced settings as the app acts on them: what the server last sent, with a change
// the user just made laid over it until a pull carries it. A change the server refuses is taken
// back; the core says it was not saved.
import { useEffect } from "react";

import type { UserSettings } from "../generated/UserSettings";
import { diaryNow, useDiary } from "./app-state";
import { core } from "./ipc";
import { createStore, useStore } from "./store";

const pending = createStore<Partial<UserSettings>>({});

/** `changes` without the keys whose value `pulled` already has. */
export function stillPending(
  changes: Partial<UserSettings>,
  pulled: UserSettings,
): Partial<UserSettings> {
  const rest: Partial<UserSettings> = {};
  for (const [key, value] of Object.entries(changes) as [keyof UserSettings, unknown][]) {
    if (pulled[key] !== value) Object.assign(rest, { [key]: value });
  }
  return rest;
}

/** The settings to show and act on now. */
export function useSettings(): UserSettings {
  const pulled = useDiary().settings;
  const changes = useStore(pending);
  useEffect(() => {
    const rest = stillPending(pending.get(), pulled);
    if (Object.keys(rest).length !== Object.keys(pending.get()).length) pending.set(rest);
  }, [pulled]);
  return { ...pulled, ...changes };
}

/** The settings to act on now, outside a view (the player). */
export function currentSettings(): UserSettings {
  return { ...diaryNow().settings, ...pending.get() };
}

/** Shows the change at once, sends it, and takes it back if the server could not be told. */
export async function changeSettings(change: Partial<UserSettings>): Promise<void> {
  pending.set((before) => ({ ...before, ...change }));
  if (await core.changeSettings(change)) return;
  pending.set((now) => {
    const rest = { ...now };
    for (const key of Object.keys(change) as (keyof UserSettings)[]) delete rest[key];
    return rest;
  });
}
