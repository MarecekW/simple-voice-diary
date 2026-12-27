// The console's two windows: the display, which shows whatever the machine is doing (playing or
// recording), and under it the note of what plays.
import { entriesOn, localParts } from "@repo/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { clsx } from "clsx";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { noteOf } from "../diary/layout";
import { entryMenu } from "../diary/menu";
import type { Entry } from "../generated/Entry";
import { InlineEdit } from "../inspector/inline-edit";
import { appState, useAppState, useDiary } from "../lib/app-state";
import { formatDay, formatTime } from "../lib/dates";
import { formatRate } from "../lib/format";
import { useStore } from "../lib/store";
import { microphoneSettings } from "../lib/system";
import { player } from "../player/state";
import { rowMenuHandlers } from "../ui/chrome";
import { LevelMeter, PlayCounter, RecordCounter, SeekBar } from "./meters";
import { HINT_LINE, LAMP, Legend, HifiBadge, lampOf, startingLamp } from "./parts";

/** The entry in the player, while there is one and nothing records. */
function usePlaying(): Entry | null {
  const recording = useAppState((s) => s.recording !== null);
  const { status, entryId } = useStore(player, (s) => ({ status: s.status, entryId: s.entryId }));
  const { entries } = useDiary();
  if (recording || status === "idle" || entryId === null) return null;
  return entries.find((e) => e.id === entryId) ?? null;
}

export function Display() {
  const { t } = useTranslation();
  const recording = useAppState((s) => s.recording);
  const hint = useAppState((s) => s.hint);
  const reach = useAppState((s) => s.reach);
  const platform = useAppState((s) => s.platform);
  const state = useStore(player, (s) => ({
    status: s.status,
    rate: s.rate,
    fetched: s.fetched,
    entryId: s.entryId,
    position: s.position,
    count: s.count,
    source: s.source,
    seekable: s.seekable,
    missed: s.missedAt !== null,
  }));
  const { entries } = useDiary();
  const playing = usePlaying();
  // The right mouse button on the display: the menu of the entry in it, as on its card.
  const displayMenu = rowMenuHandlers("display", () => {
    const now = appState.get();
    return playing && now ? entryMenu(playing, now, t) : { id: "display", title: "", actions: [] };
  });
  // An entry's day does not depend on the moment; "now" only leaves out the future.
  const [now] = useState(Date.now);
  const isRecording = recording !== null;
  const starting = useAppState((s) => s.starting);
  const isPlaying = state.status !== "idle";

  const lamp = isRecording
    ? { ...LAMP.record, word: t("status.recording") }
    : starting
      ? startingLamp(t)
      : lampOf(state.status, state.fetched, t);

  // Which entry of its day is playing, of how many that day has: "2/7", counted from the
  // day's first, as on the phone; not the place in the queue. Of what a search found, it is the
  // queue that was asked for: its place there, and what was looked for.
  let place = "";
  const current = entries.find((e) => e.id === state.entryId);
  if (isPlaying && state.source !== null) {
    place = t("deck.found", {
      position: state.position,
      count: state.count,
      source: state.source,
    });
  } else if (isPlaying && current) {
    const day = localParts(current.pinnedAt, current.pinnedTz).date;
    const ids = entriesOn(entries, day, now).map((p) => p.entry.id);
    const index = ids.indexOf(current.id);
    place =
      index < 0
        ? `${String(state.position)}/${String(state.count)}`
        : `${String(index + 1)}/${String(ids.length)}`;
  }

  const line = recording
    ? t("console.recordingSince", { time: formatTime(recording.startedAtMs) })
    : isPlaying
      ? (current?.title ?? t("day.untitled"))
      : hint === "none"
        ? "–"
        : t(HINT_LINE[hint]);

  const missedNote =
    !isRecording && state.missed
      ? t(reach === "ok" ? "console.missed.failed" : "console.missed.offline")
      : null;
  let subline = " ";
  if (!isRecording && isPlaying && playing) {
    const parts = localParts(playing.pinnedAt, playing.pinnedTz);
    subline =
      state.status !== "loading" && !state.seekable
        ? t("console.notSeekable")
        : `${formatDay(parts.date)} · ${parts.time}`;
  }
  const settings = microphoneSettings(platform);

  return (
    <div
      {...displayMenu}
      className="flex h-[168px] shrink-0 flex-col gap-[5px] rounded-block border border-border bg-sunken px-3 py-2.5"
    >
      <div className="flex h-[18px] items-center gap-2">
        <span
          className={clsx("size-[9px] rounded-full transition-colors duration-200", lamp.className)}
        />
        <span className="w-[72px] font-mono text-caption font-medium uppercase text-ink">
          {lamp.word}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-muted">
          {isPlaying ? place : ""}
        </span>
        {/* The speed, when it is not the normal one. */}
        <span className="font-mono text-caption font-medium text-accent">
          {state.rate === 1 || isRecording ? "" : t("deck.rate", { rate: formatRate(state.rate) })}
        </span>
        <HifiBadge />
      </div>
      <div className="flex h-5 items-center">
        {hint === "permissionDenied" && !isRecording && !isPlaying && settings !== null ? (
          // The line is the way to the setting that allows the microphone.
          <button
            type="button"
            onClick={() => void openUrl(settings)}
            className="w-full cursor-pointer truncate text-left text-body font-medium text-accent"
          >
            {line}
          </button>
        ) : !isRecording && isPlaying && playing ? (
          // A double click on the name names it, there and then.
          <InlineEdit
            key={playing.id}
            entryId={playing.id}
            field="title"
            initial={playing.title ?? ""}
            className="text-body font-semibold"
          >
            <span className="block truncate text-body font-semibold text-ink">{line}</span>
          </InlineEdit>
        ) : (
          <span
            className={clsx(
              "truncate text-body",
              isRecording ? "font-semibold text-ink" : "text-muted",
            )}
          >
            {line}
          </span>
        )}
      </div>
      <span
        className={clsx(
          "h-4 truncate font-mono text-caption leading-4 transition-colors duration-200",
          missedNote === null ? "text-muted" : "text-accent",
        )}
      >
        {missedNote ?? subline}
      </span>
      {recording ? (
        <>
          <RecordCounter since={recording.startedAtMs} />
          {/* Where the seek bar is while playing: the same room, the microphone's level. */}
          <div className="flex flex-col gap-1">
            <LevelMeter isLive />
            <span className="h-3.5" />
          </div>
        </>
      ) : (
        <>
          <PlayCounter />
          <SeekBar lamp={lamp.css} />
        </>
      )}
    </div>
  );
}

/**
 * The console's second window: the note of the entry in the display, to be read while it is
 * heard. It follows the player alone: stopped, it is empty, as the display is. It takes
 * whatever room the window's height leaves; a long note scrolls inside it.
 */
export function NoteWindow() {
  const { t } = useTranslation();
  const entry = usePlaying();
  const note = entry ? noteOf(entry) : null;
  const parts = entry ? localParts(entry.pinnedAt, entry.pinnedTz) : null;
  return (
    <div className="flex min-h-20 flex-1 flex-col gap-1 overflow-hidden rounded-block border border-border bg-sunken px-3 pb-2.5">
      <div className="flex h-6 shrink-0 items-center gap-2">
        <Legend text={t("entry.note")} />
        <span className="flex-1" />
        {parts && (
          <span className="truncate font-mono text-[10px] text-muted">
            {`${formatDay(parts.date)} · ${parts.time}`}
          </span>
        )}
      </div>
      {entry ? (
        <InlineEdit
          key={entry.id}
          entryId={entry.id}
          field="note"
          initial={entry.note ?? ""}
          className="text-[13px]"
        >
          {/* No note: a dash, as the display has when it has nothing to say. */}
          <div
            className={clsx(
              "min-h-0 flex-1 select-text overflow-y-auto whitespace-pre-wrap text-[13px]",
              note === null ? "text-muted" : "text-ink",
            )}
          >
            {note ?? "–"}
          </div>
        </InlineEdit>
      ) : (
        <div className="text-[13px] text-muted">–</div>
      )}
    </div>
  );
}
