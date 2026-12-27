// What opens under the app's mark in the menu bar: a small console of its own, for what is done
// without opening the diary. A display that says what the machine is doing; one row of keys, PLAY,
// REC (the largest), the trash and the pencil; and in the display's corner the way to the diary.
// PLAY only goes on with what the display names: what to play is chosen in the window, where
// the list says what it is.
import { clsx } from "clsx";
import { ArrowUpRight, Circle, Pause, Pencil, Play, Square, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { LevelMeter, PlayCounter, RecordCounter } from "../console/meters";
import {
  ConsoleKey,
  FILLED,
  HINT_LINE,
  ICON,
  Legend,
  HifiBadge,
  REC_STARTING,
  lampOf,
  startingLamp,
} from "../console/parts";
import { useAppState, useDiary } from "../lib/app-state";
import { formatTime } from "../lib/dates";
import { core } from "../lib/ipc";
import { useSettings } from "../lib/settings";
import { useStore } from "../lib/store";
import { useDarkClass } from "../lib/theme";
import { playback, player } from "../player/state";
import { Key } from "../ui/kit";
import { syncLamp } from "../ui/sync";
import { fitWindow } from "./fit";

const COUNTER = "h-[26px] font-mono text-title font-medium leading-[26px] tabular-nums";

function useLine(): string {
  const { t } = useTranslation();
  const recording = useAppState((s) => s.recording);
  const hint = useAppState((s) => s.hint);
  const { status, entryId } = useStore(player, (s) => ({ status: s.status, entryId: s.entryId }));
  const { entries } = useDiary();
  if (recording) return t("console.recordingSince", { time: formatTime(recording.startedAtMs) });
  const playing = status === "idle" ? undefined : entries.find((e) => e.id === entryId);
  if (playing) return playing.title ?? t("day.untitled");
  return hint === "none" ? "–" : t(HINT_LINE[hint]);
}

function Display() {
  const { t } = useTranslation();
  const recording = useAppState((s) => s.recording);
  const starting = useAppState((s) => s.starting);
  const sync = useAppState(syncLamp);
  const { status, fetched } = useStore(player, (s) => ({ status: s.status, fetched: s.fetched }));
  const lamp = recording
    ? { className: "bg-record", word: t("status.recording") }
    : starting
      ? startingLamp(t)
      : lampOf(status, fetched, t);
  return (
    <div className="flex flex-col gap-1.5 rounded-block border border-border bg-sunken px-2.5 py-2">
      <div className="flex h-4 items-center gap-2">
        <span
          className={clsx("size-[9px] rounded-full transition-colors duration-200", lamp.className)}
        />
        <span className="flex-1 font-mono text-caption font-medium uppercase text-ink">
          {lamp.word}
        </span>
        <HifiBadge />
        <span className="flex items-center gap-[5px]">
          <span className={clsx("size-[7px] rounded-[2px]", sync.lamp)} />
          <span className="font-mono text-[10px] font-medium uppercase text-muted">
            {t(sync.word)}
          </span>
        </span>
        <button
          type="button"
          aria-label={t("menubar.open")}
          title={t("menubar.open")}
          onClick={() => void core.openDiary()}
          className="-my-1 -mr-1 flex size-6 items-center justify-center rounded-control text-muted transition-colors duration-150 hover:bg-border hover:text-ink"
        >
          <ArrowUpRight className="size-3.5" strokeWidth={2.2} />
        </button>
      </div>
      <div className="h-[18px] truncate text-[13px] font-medium leading-[18px] text-ink">
        {useLine()}
      </div>
      {recording ? (
        <RecordCounter since={recording.startedAtMs} className={COUNTER} />
      ) : (
        <PlayCounter className={COUNTER} />
      )}
      <LevelMeter isLive={recording !== null} count={40} height={18} />
    </div>
  );
}

/** The keys stand in one row, as on the phone's deck: one height, REC the widest. */
const KEY = { width: 52, height: 44 };
const REC = { width: 90, height: 44 };

/** PLAY/PAUSE for the entry in the display; off with nothing there. */
function PlayKey() {
  const { t } = useTranslation();
  const status = useStore(player, (s) => s.status);
  const starting = useAppState((s) => s.starting);
  return status === "playing" || status === "loading" ? (
    <ConsoleKey
      {...KEY}
      icon={<Pause className={clsx(ICON, "text-accent")} {...FILLED} />}
      legend={t("deck.pause")}
      onClick={() => playback.pause()}
    />
  ) : (
    <ConsoleKey
      {...KEY}
      icon={<Play className={clsx(ICON, "text-ok")} {...FILLED} />}
      legend={t("deck.play")}
      disabled={status !== "paused" || starting}
      onClick={() => playback.resume()}
    />
  );
}

export function Panel() {
  const { t } = useTranslation();
  useDarkClass(useSettings().theme);
  const account = useAppState((s) => s.account);
  const isRecording = useAppState((s) => s.recording !== null);
  const starting = useAppState((s) => s.starting);
  const isOpen = account !== null && !account.mustChangePassword;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => fitWindow(box.current), []);
  useEffect(() => {
    requestAnimationFrame(() => void core.panelDrawn());
  }, []);
  return (
    <div
      ref={box}
      className="flex w-[300px] flex-col gap-3 overflow-hidden rounded-[12px] border border-border bg-card p-3.5"
    >
      <Display />
      {isOpen ? (
        // They never move: what a recording can become stands beside REC, off until one runs.
        <div className="flex items-start justify-between">
          <PlayKey />
          <div className="flex flex-col items-center gap-1">
            <Key
              kind="record"
              {...REC}
              aria-label={t(isRecording ? "menubar.stop" : "menubar.record")}
              onClick={() => void core.toggleRecording()}
            >
              {isRecording ? (
                <Square className="size-4" fill="currentColor" />
              ) : (
                <Circle className={clsx("size-4", starting && REC_STARTING)} fill="currentColor" />
              )}
            </Key>
            <Legend text={t(isRecording ? "deck.stop" : "deck.rec")} />
          </div>
          <ConsoleKey
            {...KEY}
            icon={<Trash2 className={clsx(ICON, "text-record")} />}
            legend={t("deck.discard")}
            disabled={!isRecording}
            onClick={() => void core.stopRecording("discard")}
          />
          {/* Saved, and the diary opens on it, to be named. */}
          <ConsoleKey
            {...KEY}
            icon={<Pencil className={clsx(ICON, "text-info")} />}
            legend={t("deck.name")}
            disabled={!isRecording}
            onClick={() => void core.stopRecording("saveAndName")}
          />
        </div>
      ) : (
        <p className="text-caption text-muted">{t("menubar.signedOut")}</p>
      )}
    </div>
  );
}
