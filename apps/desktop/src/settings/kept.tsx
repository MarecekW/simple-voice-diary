// Kept on this computer: how many days of recordings are kept ready to play (offline too), with the
// space each choice takes; what is kept now; what fetching is doing or why it waits; and the copies
// of older entries kept only because they were played.
import { CACHE_CHOICES, type CacheChoice, formatSize, windowBytes } from "@repo/core";
import { clsx } from "clsx";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppState, useDiary } from "../lib/app-state";
import { core } from "../lib/ipc";
import { Key, Panel } from "../ui/kit";
import { ConfirmKey } from "./panels";

function Row({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex h-7 items-center">
      <span className="flex-1 text-body text-muted">{label}</span>
      <span
        className={clsx(
          "truncate font-mono text-caption transition-colors duration-200",
          warn ? "text-accent" : "text-ink",
        )}
      >
        {value}
      </span>
    </div>
  );
}

export function KeptPanel() {
  const { t } = useTranslation();
  const { entries, serverAudio } = useDiary();
  const cache = useAppState((s) => s.cache);
  const chosen = useAppState((s) => s.prefs.cacheDays);
  const sizes: Record<string, number> = {};
  for (const [id, audio] of Object.entries(serverAudio)) {
    if (audio.sizeBytes !== null) sizes[id] = audio.sizeBytes;
  }
  // The windows' sizes are counted from when the panel opened.
  const [now] = useState(Date.now);
  const label = (choice: CacheChoice) =>
    choice === null
      ? t("menu.kept.all")
      : choice >= 365
        ? t("menu.kept.year")
        : t("menu.kept.days", { count: choice });
  const fetching = cache.fetching
    ? t("menu.kept.fetchingValue", { done: cache.fetching[0], of: cache.fetching[1] })
    : cache.waiting
      ? t(cache.waiting === "offline" ? "menu.kept.waiting.offline" : "menu.kept.waiting.spaceMac")
      : t("menu.kept.upToDate");
  return (
    <Panel title={t("menu.kept.titleMac")}>
      <div className="flex gap-2 p-2">
        {CACHE_CHOICES.map((choice) => (
          <Key
            key={String(choice)}
            kind={choice === chosen ? "accent" : "flat"}
            height={46}
            inset={4}
            fills
            onClick={() => void core.chooseCache(choice)}
          >
            <span className="flex flex-col items-center gap-px leading-tight">
              <span>{label(choice)}</span>
              <span className="font-mono text-[11px] opacity-75">
                {formatSize(windowBytes({ entries, sizes, now, windowDays: choice }))}
              </span>
            </span>
          </Key>
        ))}
      </div>
      <div className="flex flex-col gap-0.5 px-3 pb-3">
        <p className="pb-1 text-caption text-muted">{t("menu.kept.noteMac")}</p>
        <Row
          label={t("menu.kept.now")}
          value={t("menu.kept.nowValue", { count: cache.copies, size: formatSize(cache.bytes) })}
        />
        <Row label={t("menu.kept.fetching")} value={fetching} warn={cache.waiting === "space"} />
        {cache.extraCount >= 1 && (
          <>
            <p className="pt-1.5 text-caption text-muted">
              {t("menu.kept.extraMac", {
                count: cache.extraCount,
                size: formatSize(cache.extraBytes),
              })}
            </p>
            <ConfirmKey
              label={t("menu.kept.remove")}
              confirm={t("menu.kept.removeConfirmMac")}
              height={30}
              run={() => void core.removeOlderCopies()}
            />
          </>
        )}
      </div>
    </Panel>
  );
}
