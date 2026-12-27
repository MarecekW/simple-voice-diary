// The inspector: one entry, to give it a name, a note, tags and another time. It stands beside the
// list, which stays in use: selecting another entry there brings that one here. Everything saves
// itself as it is typed; there is nothing to confirm.
import {
  cleanLine,
  formatDuration,
  isStrongTagColor,
  localParts,
  normalizeTagName,
  PALE_TAG_COLORS,
  STRONG_TAG_COLORS,
  tagDisplayName,
} from "@repo/core";
import { clsx } from "clsx";
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Account } from "../generated/Account";
import type { Entry } from "../generated/Entry";
import type { Tag } from "../generated/Tag";
import { useAppState, useDiary } from "../lib/app-state";
import { formatDay } from "../lib/dates";
import { core } from "../lib/ipc";
import { tagBackground } from "../lib/tag-colors";
import { uiActions } from "../lib/ui";
import { dragRegion } from "../ui/drag-region";
import { Key, Line, Panel } from "../ui/kit";
import { limits } from "./inline-edit";
import { fitting, savedNote, savedTitle } from "./text";

export const INSPECTOR_WIDTH = 320;

/** Typing has paused this long: one change is sent, not one per letter. */
const SAVE_AFTER_MS = 700;

const edit = (
  entryId: string,
  change: { fields?: Record<string, string | null>; tagsAdd?: string[]; tagsRemove?: string[] },
) =>
  core.editEntry(entryId, {
    fields: change.fields ?? {},
    tagsAdd: change.tagsAdd ?? [],
    tagsRemove: change.tagsRemove ?? [],
  });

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
          <Tags entry={entry} tags={diary.tags} account={account} />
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

function Tags({ entry, tags, account }: { entry: Entry; tags: Tag[]; account: Account }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const [newTag, setNewTag] = useState("");
  const known = new Map(tags.map((tag) => [tag.name, tag]));
  const others = tags.filter((tag) => !entry.tags.includes(tag.name));
  const perEntry = account.tagsPerEntry;
  const isFull = entry.tags.length >= perEntry;
  const isDeleted = entry.deletedAt !== null;
  const canColor = picked !== null && entry.tags.includes(picked) && !isDeleted;

  const addTag = () => {
    const display = fitting(tagDisplayName(cleanLine(newTag)), account.tagMaxLength);
    if (display === "" || entry.tags.includes(normalizeTagName(display))) return;
    // The server takes so many tags on an entry and no more.
    if (entry.tags.length >= perEntry) return;
    setNewTag("");
    void edit(entry.id, { tagsAdd: [display] }).then((saved) => {
      // Not taken: the tag stands in the field again, unless something else was typed.
      if (!saved) setNewTag((now) => (now === "" ? newTag : now));
    });
  };

  return (
    <Panel title={t("entry.tags")}>
      <div className={clsx("flex flex-col gap-2.5 p-3", isDeleted && "pointer-events-none")}>
        {entry.tags.length === 0 ? (
          <p className="text-caption text-muted">{t("entry.noTags")}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {entry.tags.map((name) => {
              const color = known.get(name)?.color;
              const strong = isStrongTagColor(color);
              return (
                <span
                  key={name}
                  className={clsx(
                    "inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 ring-inset transition-[box-shadow,background-color] duration-150",
                    tagBackground(color) ?? "bg-sunken",
                    picked === name ? "ring-[1.5px] ring-ink" : "ring-0",
                  )}
                >
                  {/* Picked for its colour; picking again lets it go. */}
                  <button
                    type="button"
                    onClick={() => setPicked(picked === name ? null : name)}
                    className={clsx(
                      "text-caption font-medium",
                      strong ? "text-on-tag-strong" : "text-ink",
                    )}
                  >
                    {known.get(name)?.displayName ?? name}
                  </button>
                  <button
                    type="button"
                    aria-label={t("entry.removeTag")}
                    onClick={() => void edit(entry.id, { tagsRemove: [name] })}
                    className={strong ? "text-on-tag-strong" : "text-muted"}
                  >
                    <X className="size-2.5" strokeWidth={3.4} />
                  </button>
                </span>
              );
            })}
          </div>
        )}
        {/* A tag's colour: pick the tag, then a colour. It colours every entry with that tag.
            The colours are always there, dim until a tag is picked, so picking moves nothing. */}
        <div
          className={clsx(
            "flex flex-col gap-1.5 transition-opacity duration-150",
            picked === null ? "opacity-40" : "opacity-100",
            !canColor && "pointer-events-none",
          )}
        >
          <ColorRow
            label={t("entry.pale")}
            names={PALE_TAG_COLORS}
            current={picked === null ? null : (known.get(picked)?.color ?? null)}
            choose={(color) => picked !== null && void core.setTagColor(picked, color)}
            noColor={t("entry.noColor")}
          />
          <ColorRow
            label={t("entry.strong")}
            names={STRONG_TAG_COLORS}
            current={picked === null ? null : (known.get(picked)?.color ?? null)}
            choose={(color) => picked !== null && void core.setTagColor(picked, color)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex gap-2">
            <input
              value={newTag}
              placeholder={t("entry.addTag")}
              disabled={isFull}
              spellCheck={false}
              onChange={(e) => setNewTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addTag();
              }}
              className="h-[34px] min-w-0 flex-1 select-text rounded-control border border-border bg-surface px-2.5 text-body text-ink outline-none transition-colors duration-150 placeholder:text-muted focus:border-accent disabled:opacity-60"
            />
            <Key
              kind="hard"
              height={34}
              disabled={isFull || tagDisplayName(newTag) === ""}
              onClick={addTag}
            >
              {t("entry.add")}
            </Key>
          </div>
          {isFull && (
            <p className="text-caption text-muted">{t("entry.tagsFullMac", { count: perEntry })}</p>
          )}
        </div>
        {others.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {others.map((tag) => (
              <button
                key={tag.name}
                type="button"
                onClick={() => void edit(entry.id, { tagsAdd: [tag.displayName] })}
                className="rounded-pill border border-dashed border-border px-2.5 py-[3px] text-caption text-muted transition-colors duration-150 hover:text-ink"
              >
                {tag.displayName}
              </button>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

/** A row of the colours a tag can have; the pale row ends with "none". */
function ColorRow({
  label,
  names,
  current,
  choose,
  noColor,
}: {
  label: string;
  names: readonly string[];
  current: string | null;
  choose: (color: string | null) => void;
  /** The label of "no colour", on the row that offers it. */
  noColor?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-11 text-caption text-muted">{label}</span>
      {names.map((name) => (
        <button
          key={name}
          type="button"
          aria-label={name}
          onClick={() => choose(name)}
          className={clsx(
            "size-[26px] rounded-control transition-shadow duration-150",
            tagBackground(name),
            current === name
              ? "shadow-[inset_0_0_0_2px_rgb(var(--color-ink))]"
              : "shadow-[inset_0_0_0_1px_rgb(var(--color-border))]",
          )}
        />
      ))}
      {noColor !== undefined && (
        <button
          type="button"
          aria-label={noColor}
          onClick={() => choose(null)}
          className="flex size-[26px] items-center justify-center rounded-control border border-border text-muted"
        >
          <X className="size-3" strokeWidth={2} />
        </button>
      )}
    </div>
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
