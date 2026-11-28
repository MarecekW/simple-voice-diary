import { useTranslation } from "react-i18next";

import { Chip, type ChipTone } from "~/components/ui/chip";
import { useSyncStatus } from "~/lib/diary";
import type { SyncStatus } from "~/lib/engine";

/** The sync state in a word and a colour: the same wherever it is shown. */
function syncWord(status: SyncStatus): {
  tone: ChipTone;
  key:
    | "status.syncing"
    | "status.outdated"
    | "status.serverTooOld"
    | "status.offline"
    | "status.noServer"
    | "status.syncError"
    | "status.serverFull"
    | "status.synced";
} {
  if (status.syncing) return { tone: "warn", key: "status.syncing" };
  // The server refuses this version: nothing will sync until the app is updated.
  if (status.outdated) return { tone: "error", key: "status.outdated" };
  // The other way round: this app needs a newer server.
  if (status.serverTooOld) return { tone: "error", key: "status.serverTooOld" };
  // Not errors: the phone waits, and everything recorded is kept until it can be sent.
  if (status.reach === "offline") return { tone: "neutral", key: "status.offline" };
  if (status.reach === "unreachable") return { tone: "warn", key: "status.noServer" };
  // Not an error of the phone's either: recordings wait here until the server has room.
  if (status.serverStorage === "full") return { tone: "warn", key: "status.serverFull" };
  if (status.failed) return { tone: "error", key: "status.syncError" };
  return { tone: "ok", key: "status.synced" };
}

export function SyncChip() {
  const { t } = useTranslation();
  const word = syncWord(useSyncStatus());
  return <Chip bare tone={word.tone} label={t(word.key)} />;
}
