// The inspector: one entry, to give it a name, a note, tags and another time. It stands beside the
// list, which stays in use: selecting another entry there brings that one here. Everything saves
// itself as it is typed; there is nothing to confirm.
import { formatDuration, localParts } from "@repo/core";
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Account } from "../generated/Account";
import type { Entry } from "../generated/Entry";
import { useAppState, useDiary } from "../lib/app-state";
import { formatDay } from "../lib/dates";
import { core } from "../lib/ipc";
import { uiActions } from "../lib/ui";
import { dragRegion } from "../ui/drag-region";
import { Key, Line, Panel } from "../ui/kit";
import { limits } from "./inline-edit";
import { edit } from "./edit";
import { Tags } from "./tags";
import { fitting, savedNote, savedTitle } from "./text";

export const INSPECTOR_WIDTH = 320;

/** Typing has paused this long: one change is sent, not one per letter. */
const SAVE_AFTER_MS = 700;

/** An instant as `<input type="datetime-local">` writes it: this computer's own time. */
function localInput(instant: string): string {
  const date = new Date(instant);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function Header({ close }: { close: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      {...dragRegion}
      className="flex h-[52px] shrink-0 items-center gap-2 border-b border-border px-3.5"
    >
      <h2 {...dragRegion} className="flex-1 text-title font-bold text-ink">
        {t("entry.title")}
      </h2>
      <Key kind="flat" height={28} width={28} aria-label={t("entry.close")} onClick={close}>
        <X className="size-3.5" strokeWidth={2.6} />
      </Key>
    </div>
  );
}

export function Inspector({ entryId }: { entryId: string }) {
  const diary = useDiary();
  const account = useAppState((s) => s.account);
  const entry = diary.entries.find((e) => e.id === entryId);
  if (!entry || account === null) {
    return (
      <aside
        className="flex h-full shrink-0 flex-col border-l border-border bg-surface"
        style={{ width: INSPECTOR_WIDTH }}
      >
        <Header close={() => uiActions.inspect(null)} />
      </aside>
    );
  }
  return <Form entry={entry} account={account} />;
}

/** The inspector of one entry. It is made anew for each entry, with that entry's words. */
function Form({ entry, account }: { entry: Entry; account: Account }) {
  const { t } = useTranslation();
  const diary = useDiary();
  const [title, setTitle] = useState(entry.title ?? "");
  const [note, setNote] = useState(entry.note ?? "");
  const [time, setTime] = useState(() => localInput(entry.pinnedAt));
  // The name and the note as they were when last read or saved, and as typed: read by the
  // save that runs when the inspector closes, after this render's values are gone.
  const loaded = useRef({ title: entry.title ?? "", note: entry.note ?? "" });
  const typed = useRef({ title: entry.title ?? "", note: entry.note ?? "" });
  const saving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { title: titleLimit, note: noteLimit } = limits(account);
  const latest = useRef({ entry, titleLimit, noteLimit });
  useEffect(() => {
    latest.current = { entry, titleLimit, noteLimit };
  }, [entry, titleLimit, noteLimit]);

  /**
   * Saves the name and the note if they were changed here. A field nobody typed in is left
   * alone: it may have been changed on the phone meanwhile, and writing back what was shown
   * when the inspector opened would undo that.
   */
  const save = useCallback(() => {
    if (saving.current) clearTimeout(saving.current);
    saving.current = null;
    const { entry: shown, titleLimit: most, noteLimit: longest } = latest.current;
    if (shown.deletedAt !== null) return;
    const fields: Record<string, string | null> = {};
    const now = typed.current;
    const name = savedTitle(now.title, most);
    if (now.title !== loaded.current.title && name !== shown.title) fields.title = name;
    const text = savedNote(now.note, longest);
    if (now.note !== loaded.current.note && text !== shown.note) fields.note = text;
    const before = loaded.current;
    loaded.current = { ...now };
    if (Object.keys(fields).length === 0) return;
    void edit(shown.id, { fields }).then((saved) => {
      // Not taken: what was typed stays in the field and goes with the next save.
      if (!saved) loaded.current = before;
    });
  }, []);

  const saveSoon = () => {
    if (saving.current) clearTimeout(saving.current);
    saving.current = setTimeout(save, SAVE_AFTER_MS);
  };

  // Leaving for another entry, or closing: what was typed last is not lost to the pause the
  // saving waits for.
  useEffect(() => save, [save]);

  return (
    <aside
      className="flex h-full shrink-0 flex-col border-l border-border bg-surface"
      style={{ width: INSPECTOR_WIDTH }}
    >
      <Header
        close={() => {
          save();
          uiActions.inspect(null);
        }}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-3.5 p-3">
          <Panel title={t("entry.name")}>
            <input
              value={title}
              placeholder={t("day.untitled")}
              disabled={entry.deletedAt !== null}
              spellCheck={false}
              onChange={(e) => {
                // Counted as the server counts: an emoji is two or more.
                const next = fitting(e.target.value, titleLimit);
                setTitle(next);
                typed.current.title = next;
                saveSoon();
              }}
              className="h-10 select-text bg-transparent px-3 text-body font-semibold text-ink outline-none placeholder:text-muted disabled:opacity-60"
            />
          </Panel>
          <Panel title={t("entry.note")}>
            <textarea
              value={note}
              disabled={entry.deletedAt !== null}
              onChange={(e) => {
                const next = fitting(e.target.value, noteLimit);
                setNote(next);
                typed.current.note = next;
                saveSoon();
              }}
              className="h-[130px] resize-none select-text bg-transparent p-3 text-body text-ink outline-none disabled:opacity-60"
            />
          </Panel>
          <Tags entry={entry} entries={diary.entries} tags={diary.tags} account={account} />
          <Details
            entry={entry}
            time={time}
            setTime={setTime}
            lengthMs={
              diary.audio.find((a) => a.entryId === entry.id)?.durationMs ??
              diary.serverAudio[entry.id]?.durationMs ??
              null
            }
          />
          {entry.deletedAt !== null && (
            <Panel title={t("entry.deleted")}>
              <div className="flex flex-col gap-2 p-3">
                <Key
                  kind="accent"
                  fills
                  onClick={() => {
                    void core.restoreEntry(entry.id);
                    uiActions.inspect(null);
                  }}
                >
                  {t("entry.restore")}
                </Key>
                <p className="text-caption text-muted">{t("entry.trashNote")}</p>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </aside>
  );
}

function Details({
  entry,
  time,
  setTime,
  lengthMs,
}: {
  entry: Entry;
  time: string;
  setTime: (time: string) => void;
  lengthMs: number | null;
}) {
  const { t } = useTranslation();
  const recorded = localParts(entry.recordedAt, entry.recordedTz);
  return (
    <Panel title={t("entry.details")}>
      <Line label={t("entry.time")}>
        <input
          type="datetime-local"
          value={time}
          disabled={entry.deletedAt !== null}
          onChange={(e) => {
            setTime(e.target.value);
            const chosen = new Date(e.target.value);
            // The field speaks in this computer's time, so the entry now belongs to its zone.
            if (Number.isNaN(chosen.getTime())) return;
            if (Math.abs(chosen.getTime() - new Date(entry.pinnedAt).getTime()) < 60_000) return;
            void edit(entry.id, {
              fields: {
                pinnedAt: chosen.toISOString(),
                pinnedTz: Intl.DateTimeFormat().resolvedOptions().timeZone,
              },
            }).then((saved) => {
              // Not taken: the field shows the time the entry still has.
              if (!saved) setTime(localInput(entry.pinnedAt));
            });
          }}
          className="select-text bg-transparent font-mono text-caption text-ink outline-none disabled:opacity-60"
        />
      </Line>
      <Line label={t("entry.recorded")} value={`${formatDay(recorded.date)} · ${recorded.time}`} />
      <Line label={t("entry.length")} value={lengthMs === null ? "–" : formatDuration(lengthMs)} />
      <Line label={t("entry.state")} value={t(`entry.status.${entry.audioStatus}`)} isLast />
    </Panel>
  );
}
