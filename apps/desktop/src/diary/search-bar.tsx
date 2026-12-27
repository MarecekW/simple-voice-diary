// The bar over the diary's list: the field, with the tags picked standing in it, and how much was
// found. It never changes its height; what there is to pick from drops down over the list.
import {
  foundQueue,
  formatDuration,
  isSearching,
  isStrongTagColor,
  searchEntries,
  tagCounts,
  toggleField,
  toggleTag,
} from "@repo/core";
import { clsx } from "clsx";
import { Search, SquareCheck, Square, X } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { Tag } from "../generated/Tag";
import { useAppState, useDiary } from "../lib/app-state";
import { chrome, chromeActions } from "../lib/chrome";
import { searchActions, useFound } from "../lib/search";
import { useNow } from "../lib/dates";
import { useStore } from "../lib/store";
import { tagBackground } from "../lib/tag-colors";
import { ui } from "../lib/ui";
import { dragRegion } from "../ui/kit";
import { lengthOf } from "./layout";

/** One tag to look for, with how many entries asking for it as well would leave. */
function TagKey({ tag, isOn, count }: { tag: Tag; isOn: boolean; count: number }) {
  const search = useStore(ui, (s) => s.search);
  return (
    <button
      type="button"
      aria-pressed={isOn}
      // It would leave nothing: there, in its place, but not to be pressed.
      disabled={count === 0 && !isOn}
      onClick={() => searchActions.look(toggleTag(search, tag.name))}
      className={clsx(
        "flex h-7 items-center gap-1.5 rounded-pill border px-2.5 text-caption font-medium transition-[background-color,border-color,color,opacity] duration-150 disabled:opacity-40",
        isOn
          ? "border-ink bg-ink text-surface"
          : "border-border bg-surface text-ink enabled:hover:bg-sunken",
      )}
    >
      {tag.color !== null && (
        <span className={clsx("size-2 rounded-full", tagBackground(tag.color))} />
      )}
      {tag.displayName}
      <span className="font-mono text-[11px] tabular-nums opacity-70">{count}</span>
    </button>
  );
}

/** One place the text is looked for, ticked or not. */
function LookIn({ label, field }: { label: string; field: "inName" | "inNote" }) {
  const search = useStore(ui, (s) => s.search);
  const isOn = search[field];
  const Icon = isOn ? SquareCheck : Square;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={isOn}
      onClick={() => searchActions.look(toggleField(search, field))}
      className={clsx(
        "flex h-7 items-center gap-1.5 text-caption transition-colors duration-150",
        isOn ? "text-ink" : "text-muted",
      )}
    >
      <Icon className={clsx("size-3.5", isOn && "text-accent")} strokeWidth={2} />
      {label}
    </button>
  );
}

export function SearchBar({ onEnter }: { onEnter: () => void }) {
  const { t } = useTranslation();
  const { entries, tags, audio, serverAudio } = useDiary();
  const search = useStore(ui, (s) => s.search);
  const isDropped = useStore(chrome, (s) => s.isSearchDropped);
  const isRecording = useAppState((s) => s.recording !== null || s.starting);
  const found = useFound();
  const now = useNow();
  // Drawn thirty times a second while a recording runs, and counted only when something changed.
  const playable = useMemo(() => (found === null ? [] : foundQueue(found, now)), [found, now]);
  const length = useMemo(
    () => playable.reduce((sum, id) => sum + (lengthOf(id, audio, serverAudio) ?? 0), 0),
    [playable, audio, serverAudio],
  );
  const counts = useMemo(() => tagCounts(searchEntries(entries, search)), [entries, search]);
  const field = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isDropped) return;
    field.current?.focus();
    const elsewhere = (event: MouseEvent) => {
      if (event.target instanceof Node && bar.current?.contains(event.target)) return;
      chromeActions.dropSearch(false);
      field.current?.blur();
    };
    window.addEventListener("mousedown", elsewhere);
    return () => window.removeEventListener("mousedown", elsewhere);
  }, [isDropped]);
  return (
    <div ref={bar} className="relative z-10 shrink-0">
      <div
        {...dragRegion}
        className="flex h-[52px] items-center border-b border-border bg-surface px-5"
      >
        <div
          className={clsx(
            "flex h-8 min-w-0 max-w-[760px] flex-1 items-center gap-1.5 rounded-control border bg-card px-2 transition-[border-color,opacity] duration-150",
            isDropped ? "border-accent" : "border-border",
            isRecording && "opacity-50",
          )}
          // A click anywhere in the field is a click in it.
          onMouseDown={(e) => {
            if (isRecording || (e.target as HTMLElement).closest("button") !== null) return;
            if (e.target !== field.current) e.preventDefault();
            chromeActions.dropSearch(true);
          }}
        >
          <Search className="size-3.5 shrink-0 text-muted" strokeWidth={2.2} />
          {search.tags.map((name) => {
            const tag = tags.find((one) => one.name === name);
            const label = tag?.displayName ?? name;
            return (
              <button
                key={name}
                type="button"
                aria-label={t("search.removeTag", { tag: label })}
                onClick={() => searchActions.look(toggleTag(search, name))}
                className={clsx(
                  "flex h-[22px] shrink-0 animate-[fade_150ms_ease-out] items-center gap-1 rounded-pill pl-2 pr-1.5 text-caption",
                  tagBackground(tag?.color) ?? "bg-sunken",
                  isStrongTagColor(tag?.color ?? null) ? "text-on-tag-strong" : "text-ink",
                )}
              >
                {label}
                <X className="size-3" strokeWidth={2.4} />
              </button>
            );
          })}
          <input
            ref={field}
            type="text"
            value={search.text}
            disabled={isRecording}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label={t("search.open")}
            placeholder={search.tags.length === 0 ? t("search.open") : ""}
            onChange={(e) => searchActions.look({ ...search, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && search.text === "" && search.tags.length > 0) {
                searchActions.look({ ...search, tags: search.tags.slice(0, -1) });
              } else if (e.key === "Enter" || e.key === "ArrowDown") {
                e.preventDefault();
                chromeActions.dropSearch(false);
                field.current?.blur();
                onEnter();
              }
            }}
            className="h-full min-w-16 flex-1 select-text bg-transparent text-body text-ink outline-none placeholder:text-muted"
          />
          <span className="shrink-0 font-mono text-caption tabular-nums text-muted">
            {found === null
              ? t("search.shortcut")
              : t("search.found", { count: playable.length, length: formatDuration(length) })}
          </span>
          <button
            type="button"
            aria-label={t("search.clear")}
            disabled={!isSearching(search)}
            onClick={() => searchActions.look({ ...search, text: "", tags: [] })}
            className="flex size-6 shrink-0 items-center justify-center rounded-control text-muted transition-[background-color,opacity] duration-150 enabled:hover:bg-sunken disabled:opacity-0"
          >
            <X className="size-3.5" strokeWidth={2.4} />
          </button>
        </div>
      </div>
      <div
        aria-hidden={!isDropped}
        inert={!isDropped}
        // The field keeps the keyboard while the pointer picks.
        onMouseDown={(e) => e.preventDefault()}
        className={clsx(
          "absolute left-5 right-5 top-[46px] flex max-w-[760px] flex-col gap-1.5 rounded-card border border-wall-edge bg-card px-3 py-2.5 shadow-[0_4px_20px_rgba(0,0,0,0.28)] transition-[opacity,transform] duration-150 ease-out",
          isDropped ? "opacity-100" : "pointer-events-none -translate-y-1.5 opacity-0",
        )}
      >
        {tags.length > 0 && (
          <div className="flex max-h-[132px] flex-wrap gap-1.5 overflow-y-auto">
            {tags.map((tag) => (
              <TagKey
                key={tag.name}
                tag={tag}
                isOn={search.tags.includes(tag.name)}
                count={counts.get(tag.name) ?? 0}
              />
            ))}
          </div>
        )}
        <div className="flex items-center gap-3.5">
          <span className="text-caption text-muted">{t("search.lookIn")}</span>
          <LookIn label={t("search.name")} field="inName" />
          <LookIn label={t("search.note")} field="inNote" />
        </div>
      </div>
    </div>
  );
}
