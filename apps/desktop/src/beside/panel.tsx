// What opens under the app's mark in the menu bar: a small console of its own, for what is done
// without opening the diary. A display that says what the machine is doing; REC, the largest key,
// with the trash and the pencil beside it; and under a rule the way to the diary and out of the
// app. Playing is the window's: without the list beside it, a play key would not say what it plays.
import { clsx } from "clsx";
import { Circle, Pencil, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { LevelMeter, PlayCounter, RecordCounter } from "../console/meters";
import {
  ConsoleKey,
  HINT_LINE,
  Legend,
  REC_STARTING,
  lampOf,
  startingLamp,
} from "../console/parts";
import { useAppState, useDiary } from "../lib/app-state";
import { formatTime } from "../lib/dates";
import { core } from "../lib/ipc";
import { useStore } from "../lib/store";
import { player } from "../player/state";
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
        <span className="flex items-center gap-[5px]">
          <span className={clsx("size-[7px] rounded-[2px]", sync.lamp)} />
          <span className="font-mono text-[10px] font-medium uppercase text-muted">
            {t(sync.word)}
          </span>
        </span>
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

export function Panel() {
  const { t } = useTranslation();
  const account = useAppState((s) => s.account);
  const isRecording = useAppState((s) => s.recording !== null);
  const starting = useAppState((s) => s.starting);
  const isOpen = account !== null && !account.mustChangePassword;
  // Quit was pressed once: a second press quits. The key is red and says so meanwhile.
  const [confirmingQuit, setConfirmingQuit] = useState(false);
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
        // The recorder's three keys, as in the window: they never move.
        <div className="flex items-start justify-between">
          <ConsoleKey
            icon={<Trash2 className="size-[13px] text-record" />}
            legend={t("deck.discard")}
            height={40}
            disabled={!isRecording}
            onClick={() => void core.stopRecording("discard")}
          />
          <div className="flex flex-col items-center gap-1">
            <Key
              kind="record"
              height={48}
              width={128}
              aria-label={t(isRecording ? "menubar.stop" : "menubar.record")}
              onClick={() => void core.toggleRecording()}
            >
              {isRecording ? (
                <Square className="size-[14px]" fill="currentColor" />
              ) : (
                <Circle
                  className={clsx("size-[15px]", starting && REC_STARTING)}
                  fill="currentColor"
                />
              )}
            </Key>
            <Legend text={t(isRecording ? "deck.stop" : "deck.rec")} />
          </div>
          {/* Saved, and the diary opens on it, to be named. */}
          <ConsoleKey
            icon={<Pencil className="size-[13px] text-info" />}
            legend={t("deck.name")}
            height={40}
            disabled={!isRecording}
            onClick={() => void core.stopRecording("saveAndName")}
          />
        </div>
      ) : (
        <p className="text-caption text-muted">{t("menubar.signedOut")}</p>
      )}
      <div className="h-px bg-border" />
      <div className="flex gap-2">
        <Key kind="flat" height={30} fills onClick={() => void core.openDiary()}>
          {t("menubar.open")}
        </Key>
        {/* Asked twice, as signing out is: a stray click would end recording from anywhere. */}
        <Key
          kind={confirmingQuit ? "record" : "flat"}
          height={30}
          width={128}
          onClick={() => {
            if (confirmingQuit) void core.quit();
            else setConfirmingQuit(true);
          }}
          // Moving away is "no": the key does not stay armed.
          onMouseLeave={() => {
            setConfirmingQuit(false);
          }}
        >
          {t(confirmingQuit ? "menubar.quitConfirm" : "menu.quit")}
        </Key>
      </div>
    </div>
  );
}
