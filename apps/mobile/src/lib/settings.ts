// Changing one of the user's synced settings. A change is shown and acted on
// at once, and stands over what the server last said until the server says the same; one
// the server could not be told is taken back, and a toast says so.
import type { UserSettings } from "@repo/core";
import i18n from "i18next";

import { apiFor, attempt } from "~/lib/api";
import { readSettings, syncAtOnce, touchDiary } from "~/lib/engine";
import { applySettings } from "~/lib/player";
import { getSession } from "~/lib/session";
import { applyTheme } from "~/lib/theme";
import { reason, toast } from "~/lib/toast";

let pending: Partial<UserSettings> = {};

/** The settings to act on: the server's, with what was chosen here and not yet confirmed. */
export function withPending(server: UserSettings): UserSettings {
  for (const key of Object.keys(pending) as (keyof UserSettings)[])
    if (server[key] === pending[key]) delete pending[key];
  return { ...server, ...pending };
}

async function apply(): Promise<void> {
  const settings = withPending(await readSettings());
  applySettings(settings);
  applyTheme(settings.theme);
  // The diary is read again, so every screen sees the choice.
  touchDiary();
}

export async function changeSettings(patch: Partial<UserSettings>): Promise<void> {
  const session = getSession();
  if (session === null) return;
  pending = { ...pending, ...patch };
  await apply();
  const result = await attempt((signal) =>
    apiFor(session.serverUrl).PATCH("/api/v1/me/settings", { body: patch, signal }),
  );
  if (!result.ok) {
    // Only what this change set, and only if nothing newer has replaced it meanwhile.
    for (const key of Object.keys(patch) as (keyof UserSettings)[])
      if (pending[key] === patch[key]) delete pending[key];
    toast.error(i18n.t("failed.setting"), reason(result.code));
    await apply();
    return;
  }
  // Fetched at once, whatever the app had decided to wait for: the pull confirms the change.
  await syncAtOnce();
}
