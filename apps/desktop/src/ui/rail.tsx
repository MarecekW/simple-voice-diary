// The rail at the window's left edge: the app's places, one key each, the one in front lit; under
// them the sync state as a lamp with a word, and the settings.
import { clsx } from "clsx";
import { BookMarked, MonitorSmartphone, Server, Settings, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useAppState } from "../lib/app-state";
import { useStore } from "../lib/store";
import { type Place, ui, uiActions } from "../lib/ui";
import { dragRegion } from "./drag-region";
import { syncLamp } from "./sync";

export const RAIL_WIDTH = 80;

function RailKey({
  isOn,
  legend,
  mark,
  label,
  onClick,
}: {
  isOn: boolean;
  legend: string;
  mark: ReactNode;
  label?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label ?? legend}
      onClick={onClick}
      className={clsx(
        "relative flex h-[52px] w-[68px] flex-col items-center justify-center gap-1 overflow-hidden rounded-block border transition-colors duration-[180ms] ease-out",
        isOn ? "border-border bg-card text-ink" : "border-transparent text-muted hover:bg-card/50",
      )}
    >
      {mark}
      <span className="max-w-full truncate px-1 font-mono text-[10px] font-medium uppercase tracking-[0.2px]">
        {legend}
      </span>
      {/* The lit edge: this is the place in front. */}
      <span
        className={clsx(
          "absolute inset-y-0 left-0 w-[3px] transition-colors duration-[180ms]",
          isOn ? "bg-accent" : "bg-transparent",
        )}
      />
    </button>
  );
}

const ICON = "size-[19px]";

/** The places, in the rail's order; Server and users only for an admin. */
const PLACES: { place: Place; icon: ReactNode; legend: string; adminOnly?: boolean }[] = [
  { place: "diary", icon: <BookMarked className={ICON} />, legend: "rail.diary" },
  { place: "trash", icon: <Trash2 className={ICON} />, legend: "rail.trash" },
  { place: "devices", icon: <MonitorSmartphone className={ICON} />, legend: "rail.devices" },
  { place: "admin", icon: <Server className={ICON} />, legend: "rail.server", adminOnly: true },
];

export function Rail() {
  const { t } = useTranslation();
  const place = useStore(ui, (s) => s.place);
  const isAdmin = useAppState((s) => s.account?.isAdmin ?? false);
  const sync = useAppState(syncLamp);
  const update = useAppState((s) => s.update);
  const mac = useAppState((s) => s.platform === "macos");
  return (
    <nav
      className="flex h-full shrink-0 flex-col items-center gap-1 border-r border-border bg-sunken pb-2.5"
      style={{ width: RAIL_WIDTH }}
    >
      {/* On the Mac, room for the window's buttons over the window's top edge, and a handle
          to move the window by; elsewhere the system's title bar is above it. */}
      <div {...dragRegion} className={clsx("w-full shrink-0", mac ? "h-10" : "h-2.5")} />
      {PLACES.filter((p) => isAdmin || p.adminOnly !== true).map((p) => (
        <RailKey
          key={p.place}
          isOn={place === p.place}
          legend={t(p.legend)}
          mark={p.icon}
          onClick={() => uiActions.go(p.place)}
        />
      ))}
      <div {...dragRegion} className="w-full flex-1" />
      <RailKey
        isOn={place === "sync"}
        legend={t(sync.word)}
        label={t("sync.open")}
        mark={
          <span className="flex h-5 items-center">
            <span
              className={clsx("size-3 rounded-[3px] transition-colors duration-200", sync.lamp)}
            />
          </span>
        }
        onClick={() => uiActions.go("sync")}
      />
      <RailKey
        isOn={place === "settings"}
        legend={t("rail.settings")}
        mark={
          <span className="relative">
            <Settings className={ICON} />
            {/* Over the gear's corner: it moves nothing, and fades in and out. */}
            <span
              className={clsx(
                "absolute -right-1 -top-0.5 size-[7px] rounded-full bg-accent transition-opacity duration-[220ms]",
                update ? "opacity-100" : "opacity-0",
              )}
            />
          </span>
        }
        onClick={() => uiActions.go("settings")}
      />
    </nav>
  );
}
