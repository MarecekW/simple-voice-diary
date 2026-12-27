// Recently deleted: what was deleted in the last month, newest first. Each plays for itself, and
// can be restored or opened.
import { localParts, formatDuration } from "@repo/core";
import { clsx } from "clsx";
import { FileText, Pause, Play, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { lengthOf } from "../diary/layout";
import type { Entry } from "../generated/Entry";
import { useDiary } from "../lib/app-state";
import type { RowMenu } from "../lib/chrome";
import { formatDay } from "../lib/dates";
import { core } from "../lib/ipc";
import { useStore } from "../lib/store";
import { ui, uiActions } from "../lib/ui";
import { playback, player } from "../player/state";
import { DotsKey, rowMenuHandlers } from "../ui/chrome";
import { PlaceBar } from "../ui/kit";
import { Figure, Heading, TableLine, TablePlate } from "../ui/table";
import { RefreshKey } from "../ui/refresh-key";

function TrashRow({ entry, isLast }: { entry: Entry; isLast: boolean }) {
  const { t } = useTranslation();
  const { audio, serverAudio } = useDiary();
  const status = useStore(player, (s) => (s.entryId === entry.id ? s.status : "idle"));
  const isSelected = useStore(ui, (s) => s.selection === entry.id);
  const parts = localParts(entry.pinnedAt, entry.pinnedTz);
  const isCurrent = status !== "idle";
  const ink = status === "paused" ? "text-accent" : isCurrent ? "text-ok" : null;
  const length = lengthOf(entry.id, audio, serverAudio);
  const menu = (): RowMenu => ({
    id: entry.id,
    title: entry.title ?? t("day.untitled"),
    actions: [
      {
        id: "restore",
        label: t("entry.restore"),
        icon: <Undo2 />,
        tone: "ok",
        run: () => {
          if (player.get().entryId === entry.id) playback.stop();
          if (ui.get().inspected === entry.id) uiActions.inspect(null);
          void core.restoreEntry(entry.id);
        },
      },
      {
        id: "open",
        label: t("trash.open"),
        icon: <FileText />,
        tone: "info",
        run: () => {
          uiActions.inspect(entry.id);
        },
      },
    ],
  });
  const PlayMark = isCurrent && status !== "paused" ? Pause : Play;
  return (
    <TableLine
      isLast={isLast}
      className={clsx(
        "transition-colors duration-[120ms] hover:bg-sunken/60",
        isSelected && "bg-sunken/60",
      )}
      {...rowMenuHandlers(entry.id, menu)}
    >
      <button
        type="button"
        onClick={() => {
          uiActions.select(entry.id);
          if (!isCurrent) playback.playAlone(entry.id);
          else if (status === "paused") playback.resume();
          else playback.pause();
        }}
        className="flex h-full min-w-0 flex-1 items-center gap-3 text-left"
      >
        <PlayMark
          className={clsx("size-[11px] w-3.5 shrink-0 fill-current", ink ?? "text-muted")}
          strokeWidth={0}
        />
        <span
          className={clsx(
            "min-w-0 flex-1 truncate text-body font-medium transition-colors duration-150",
            ink ?? (entry.title === null ? "text-muted" : "text-ink"),
          )}
        >
          {entry.title ?? t("day.untitled")}
        </span>
        <Figure text={`${formatDay(parts.date)} · ${parts.time}`} width={150} />
        <Figure text={length === null ? "–" : formatDuration(length)} width={60} align="right" />
      </button>
      <DotsKey label={t("trash.actions")} menu={menu} />
    </TableLine>
  );
}

export function TrashPlace() {
  const { t } = useTranslation();
  const { entries } = useDiary();
  const deleted = entries
    .filter((e) => e.deletedAt !== null)
    .sort((a, b) => ((b.deletedAt ?? "") > (a.deletedAt ?? "") ? 1 : -1));
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PlaceBar title={t("trash.title")}>
        <RefreshKey />
      </PlaceBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex max-w-[860px] flex-col gap-3 p-5">
          <p className="text-caption text-muted">{t("trash.note")}</p>
          {deleted.length === 0 ? (
            <p className="pt-[60px] text-center text-body text-muted">{t("trash.empty")}</p>
          ) : (
            <TablePlate>
              <TableLine isHeading>
                <Heading text={t("entry.name")} />
                <Heading text={t("entry.when")} width={150} />
                <Heading text={t("entry.length")} width={60} align="right" />
                <span className="w-8 shrink-0" />
              </TableLine>
              {deleted.map((entry, index) => (
                <TrashRow key={entry.id} entry={entry} isLast={index === deleted.length - 1} />
              ))}
            </TablePlate>
          )}
        </div>
      </div>
    </div>
  );
}
