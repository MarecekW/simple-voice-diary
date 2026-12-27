// The diary's lines that are not entries: the day heading, the now line, the card of the recording
// in progress, the end of the list.
import { type LocalDate, formatDuration, isSearching } from "@repo/core";
import { useTranslation } from "react-i18next";

import { formatDay, formatTime } from "../lib/dates";
import { useStore } from "../lib/store";
import { ui } from "../lib/ui";
import { dragRegion } from "../ui/drag-region";
import { CARD_GAP, liveHeight } from "./layout";

/**
 * The day, as the list's landmark. It stays at the top of the list while its day is in view,
 * so the date is always known. Today is called so, with its date beside it.
 */
export function DayHeading({ date, today }: { date: LocalDate; today: LocalDate }) {
  const { t } = useTranslation();
  return (
    // Solid: the entries pass under it.
    <div className="bg-surface pb-2.5">
      <div
        {...dragRegion}
        className="flex h-11 items-baseline gap-2.5 border-b border-border bg-surface pt-3.5"
      >
        <span {...dragRegion} className="text-[17px] font-bold text-ink">
          {date === today ? t("day.today") : formatDay(date)}
        </span>
        {date === today && (
          <span {...dragRegion} className="font-mono text-caption text-muted">
            {formatDay(date)}
          </span>
        )}
      </div>
    </div>
  );
}

/** Between what is pinned to the future and what has been: now. */
export function NowLine() {
  const { t } = useTranslation();
  return (
    <div className="flex h-[26px] items-center gap-2">
      <span className="font-mono text-[10px] font-medium uppercase text-record">
        {t("sync.now")}
      </span>
      <span className="h-px flex-1 bg-record" />
    </div>
  );
}

/**
 * The entry being recorded, at the top of today in red, growing as it is spoken. Its height
 * follows the clock, so it and the entries under it move together and evenly; nothing on
 * it is animated, which would move the card alone and fade the counter's digits.
 */
export function LiveRow({ startedAtMs, elapsedMs }: { startedAtMs: number; elapsedMs: number }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-start" style={{ paddingBottom: CARD_GAP }}>
      <span className="w-14 shrink-0 pt-[9px] font-mono text-caption tabular-nums text-record">
        {formatTime(startedAtMs)}
      </span>
      <div
        className="flex flex-1 items-baseline rounded-block border border-record bg-card px-3 py-2"
        style={{ height: liveHeight(elapsedMs) }}
      >
        <span className="text-body font-semibold text-record">{t("record.live")}</span>
        <span className="flex-1" />
        {/* Whole seconds, as on every card. */}
        <span className="font-mono text-caption tabular-nums text-muted">
          {formatDuration(Math.floor(elapsedMs / 1000) * 1000)}
        </span>
      </div>
    </div>
  );
}

/** Under what was found it says nothing: that is not where the diary begins. */
export function EndOfList() {
  const { t } = useTranslation();
  const isFound = useStore(ui, (s) => isSearching(s.search));
  return (
    <div className="flex h-full items-center justify-center text-caption text-muted">
      {isFound ? "" : t("timeline.end")}
    </div>
  );
}
