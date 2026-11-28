// A newer app, or this one too old for the server, or the server too old for this app.
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Update } from "../generated/Update";
import { useAppState } from "../lib/app-state";
import { open } from "../lib/system";
import { uiActions } from "../lib/ui";
import { Key, Panel } from "../ui/kit";

const isNeeded = (update: Update) => update.kind === "needed";

/**
 * Under the two versions on the Sync page: a newer app, or this one too old for the server,
 * as one line that leads to Settings, where the update is; or the server too old for this
 * app, whose fix is on the server.
 */
export function VersionNotice() {
  const { t } = useTranslation();
  const update = useAppState((s) => s.update);
  const tooOld = useAppState((s) => s.serverTooOld);
  const server = useAppState((s) => s.server?.version ?? "");
  const min = useAppState((s) => s.minServerVersion);
  if (update) {
    const color = isNeeded(update) ? "text-danger" : "text-accent";
    return (
      <button
        type="button"
        onClick={() => {
          uiActions.go("settings");
        }}
        className="flex h-10 w-full animate-[fade_180ms_ease-out] items-center gap-3 border-b border-border px-3 text-left transition-colors duration-[120ms] hover:bg-sunken"
      >
        <span className="text-body text-muted">{t("sync.appUpdate")}</span>
        <span className="flex-1" />
        <span className={`text-body font-semibold ${color}`}>
          {isNeeded(update)
            ? t("status.outdated")
            : t("sync.updateHere", { version: update.version })}
        </span>
        <ChevronRight className={`size-3.5 ${color}`} strokeWidth={2.6} />
      </button>
    );
  }
  if (tooOld) {
    return (
      <p className="animate-[fade_180ms_ease-out] border-b border-border px-3 py-2.5 text-caption text-danger">
        {t("sync.serverTooOldNote", { server, min })}
      </p>
    );
  }
  return null;
}

/**
 * A newer app, said as the good news it is: a panel of its own at the top of Settings, with
 * the key to that version's page. When the server refuses this app, the same panel says the
 * update is needed to sync again. The edge at its left is the news: accent for new, danger
 * for needed.
 */
export function UpdatePanel({ update }: { update: Update }) {
  const { t } = useTranslation();
  const page = useAppState((s) => s.updatePage);
  const current = useAppState((s) => s.version);
  const needed = isNeeded(update);
  const { version } = update;
  return (
    <div className="animate-[fade_200ms_ease-out]">
      <Panel title={t(needed ? "menu.update.headingNeeded" : "menu.update.heading")}>
        <div className="relative flex flex-col gap-[18px] py-[18px] pl-[22px] pr-[18px]">
          <span
            className={`absolute inset-y-0 left-0 w-1 rounded-l-block ${needed ? "bg-danger" : "bg-accent"}`}
          />
          <div className="flex flex-col gap-1.5">
            <h2 className="text-title font-bold text-ink">
              {needed ? t("menu.update.titleNeeded") : t("menu.update.title", { version })}
            </h2>
            <p className="text-body text-muted">
              {t(needed ? "menu.update.bodyNeeded" : "menu.update.body")}
            </p>
            <p className="text-caption text-muted">
              {t("menu.update.current", { version: current })}
            </p>
          </div>
          {/* The release's page has every system's download and what the version brings, so
              there is one key for both. */}
          <Key
            kind="accent"
            height={40}
            fills
            onClick={() => {
              if (page !== null) open(page);
            }}
          >
            {version === "" ? t("menu.update.getAny") : t("menu.update.get", { version })}
          </Key>
        </div>
      </Panel>
    </div>
  );
}
