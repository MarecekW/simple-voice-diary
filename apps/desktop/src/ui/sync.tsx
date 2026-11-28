// How the diary stands with the server: one reading, said as a lamp with a word (the rail, the
// panel) and as a chip (the Sync place).
import { useTranslation } from "react-i18next";

import type { AppState } from "../generated/AppState";
import { useAppState } from "../lib/app-state";
import { Chip, type ChipTone } from "./kit";

type Standing =
  "syncing" | "outdated" | "serverTooOld" | "offline" | "noServer" | "full" | "error" | "synced";

function standingOf(state: AppState): Standing {
  if (state.syncing) return "syncing";
  if (state.outdated) return "outdated";
  if (state.serverTooOld) return "serverTooOld";
  // Not errors: the computer waits, and everything recorded is kept until it can be sent.
  if (state.reach === "offline") return "offline";
  if (state.reach === "unreachable") return "noServer";
  // Not an error of this computer's: recordings wait here until the server has room.
  if (state.serverStorage === "full") return "full";
  if (state.syncFailed) return "error";
  return "synced";
}

const LAMP: Record<Standing, { word: string; lamp: string }> = {
  syncing: { word: "rail.sync.syncing", lamp: "bg-accent" },
  outdated: { word: "rail.sync.outdated", lamp: "bg-danger" },
  serverTooOld: { word: "rail.sync.serverTooOld", lamp: "bg-danger" },
  offline: { word: "rail.sync.offline", lamp: "bg-muted" },
  noServer: { word: "rail.sync.noServer", lamp: "bg-accent" },
  full: { word: "rail.sync.full", lamp: "bg-accent" },
  error: { word: "rail.sync.error", lamp: "bg-danger" },
  synced: { word: "rail.sync.synced", lamp: "bg-ok" },
};

const CHIP: Record<Standing, { label: string; tone: ChipTone }> = {
  syncing: { label: "status.syncing", tone: "warn" },
  outdated: { label: "status.outdated", tone: "error" },
  serverTooOld: { label: "status.serverTooOld", tone: "error" },
  offline: { label: "status.offline", tone: "neutral" },
  noServer: { label: "status.noServer", tone: "warn" },
  full: { label: "status.serverFull", tone: "warn" },
  error: { label: "status.syncError", tone: "error" },
  synced: { label: "status.synced", tone: "ok" },
};

/** A word and the colour of its lamp. */
export function syncLamp(state: AppState): { word: string; lamp: string } {
  return LAMP[standingOf(state)];
}

export function SyncChip() {
  const { t } = useTranslation();
  const chip = useAppState((s) => CHIP[standingOf(s)]);
  return <Chip label={t(chip.label)} tone={chip.tone} />;
}

/** How the server answers, in a word. */
export function SyncStateChip() {
  const { t } = useTranslation();
  const reach = useAppState((s) => s.reach);
  const tone = reach === "ok" ? "ok" : reach === "offline" ? "neutral" : "warn";
  return <Chip label={t(`sync.reach.${reach}`)} tone={tone} />;
}
