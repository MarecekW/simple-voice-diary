// The diary window, blurred and dimmed, behind the sign-in card, as on the phone. Drawn live, so it
// follows the window and either appearance.
import { formatDuration } from "@repo/core";
import { BookMarked, MonitorSmartphone, Settings, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

/** A sample day: how long before now each entry was made, how long it is, how tall its card. */
const SAMPLE: { minutesAgo: number; seconds: number; height: number; tint?: string }[] = [
  { minutesAgo: 12, seconds: 25, height: 86 },
  { minutesAgo: 63, seconds: 8, height: 58 },
  { minutesAgo: 182, seconds: 47, height: 70, tint: "bg-tag-sage" },
  { minutesAgo: 240, seconds: 3, height: 52 },
  { minutesAgo: 345, seconds: 116, height: 104 },
  { minutesAgo: 420, seconds: 9, height: 58, tint: "bg-tag-sky" },
  { minutesAgo: 505, seconds: 31, height: 76 },
  { minutesAgo: 560, seconds: 4, height: 52 },
  { minutesAgo: 640, seconds: 12, height: 64 },
  { minutesAgo: 700, seconds: 52, height: 88, tint: "bg-tag-peach" },
];

/** A counter with nothing loaded, as the console's. */
const ZERO = "00:00.00";

const PLACES = [
  { icon: BookMarked, word: "rail.diary" },
  { icon: Trash2, word: "rail.trash" },
  { icon: MonitorSmartphone, word: "rail.devices" },
  { icon: Settings, word: "rail.settings" },
];

/** A hard key with a mark in it, as the console's. */
function SketchKey({ mark = "bg-ink" }: { mark?: string }) {
  return (
    <div className="flex h-10 flex-1 items-center justify-center rounded-block border border-wall-edge bg-card shadow-[inset_0_-3px_0_rgb(var(--color-wall))]">
      <span className={`size-3 rounded-[2px] ${mark}`} />
    </div>
  );
}

function Sketch() {
  const { t } = useTranslation();
  const [now] = useState(Date.now);
  return (
    <div className="flex h-full bg-surface">
      <div className="flex w-20 flex-col items-center gap-1.5 border-r border-border bg-sunken">
        <div className="h-[34px]" />
        {PLACES.map(({ icon: Icon, word }, index) => (
          <div
            key={word}
            className={`flex h-[52px] w-[68px] flex-col items-center justify-center gap-1 rounded-block ${index === 0 ? "bg-card text-ink" : "text-muted"}`}
          >
            <Icon className="size-[17px]" />
            <span className="text-[10px] font-medium">{t(word)}</span>
          </div>
        ))}
        <div className="flex-1" />
        <span className="size-3 rounded-[3px] bg-ok" />
        <span className="pb-3.5 text-[10px] text-muted">{t("status.synced")}</span>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 overflow-hidden px-5">
        <div className="h-7 shrink-0" />
        <div className="flex items-baseline gap-2.5 pb-1">
          <span className="text-title font-bold text-ink">{t("day.today")}</span>
          <span className="font-mono text-caption text-muted">
            {new Date(now).toLocaleDateString(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
            })}
          </span>
        </div>
        {SAMPLE.map((entry) => (
          <div key={entry.minutesAgo} className="flex shrink-0 items-start gap-3">
            <span className="w-12 pt-2.5 font-mono text-caption text-muted">
              {new Date(now - entry.minutesAgo * 60_000).toLocaleTimeString(undefined, {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            <div
              className={`flex flex-1 items-baseline justify-between rounded-block border border-border px-3 py-[9px] text-muted ${entry.tint ?? "bg-card"}`}
              style={{ minHeight: entry.height }}
            >
              <span className="text-body font-semibold">{t("day.untitled")}</span>
              <span className="font-mono text-caption">{formatDuration(entry.seconds * 1000)}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="flex w-[380px] flex-col gap-3.5 border-l border-border bg-card px-4">
        <div className="h-7" />
        {/* The display, idle. */}
        <div className="flex h-[120px] flex-col gap-2.5 rounded-block border border-border bg-sunken p-3.5">
          <div className="flex items-center gap-2 text-ink">
            <span className="size-[9px] rounded-full bg-muted" />
            <span className="flex-1 font-mono text-caption font-medium uppercase">
              {t("status.ready")}
            </span>
            <span className="font-mono text-title font-medium">{ZERO}</span>
          </div>
          <span className="h-2 rounded-[3px] bg-border" />
        </div>
        <div className="h-[120px] rounded-block border border-border bg-card" />
        <div className="flex gap-2">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <SketchKey key={index} mark={index === 2 ? "bg-ok" : "bg-ink"} />
          ))}
        </div>
        <div className="flex-1" />
        {/* The recorder: trash, REC, pencil. */}
        <div className="flex items-center gap-2.5 pb-[18px]">
          <SketchKey />
          <div className="flex h-14 flex-[2] items-center justify-center rounded-block bg-record shadow-[inset_0_-3px_0_rgb(var(--color-record-edge))]">
            <span className="size-[18px] rounded-full bg-on-record" />
          </div>
          <SketchKey />
        </div>
      </div>
    </div>
  );
}

export function DiaryBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Blurred a little beyond its edges, so the blur does not fade out at them. */}
      <div className="absolute -inset-4 blur-[9px]">
        <Sketch />
      </div>
      <div className="absolute inset-0 bg-scrim-strong" />
    </div>
  );
}
