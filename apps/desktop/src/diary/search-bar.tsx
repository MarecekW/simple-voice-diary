// The bar over the diary's list: the field, with the tags picked standing in it, and how much was
// found. It never changes its height; what there is to pick from drops down over the list.
import {
  foundQueue,
  formatDuration,
  isStrongTagColor,
  searchEntries,
  tagCounts,
  toggleField,
  toggleTag,
} from "@repo/core";
import { clsx } from "clsx";
import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { Tag } from "../generated/Tag";
import { useAppState, useDiary } from "../lib/app-state";
import { chrome, chromeActions } from "../lib/chrome";
import { searchActions, useFound } from "../lib/search";
import { useNow } from "../lib/dates";
import { useLastOpen } from "../lib/last-open";
import { useStore } from "../lib/store";
import { tagBackground } from "../lib/tag-colors";
import { ui } from "../lib/ui";
import { dragRegion, isDragRegion } from "../ui/drag-region";
import { Key } from "../ui/kit";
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

/** One place the text is looked for: a key with a lamp that is lit while it is. */
function LookIn({ label, field }: { label: string; field: "inName" | "inNote" }) {
  const search = useStore(ui, (s) => s.search);
  const isOn = search[field];
  return (
    <Key
      kind="flat"
      height={30}
      inset={10}
      fontSize={13}
      role="checkbox"
      aria-checked={isOn}
      onClick={() => searchActions.look(toggleField(search, field))}
    >
      <span
        className={clsx(
          "h-1 w-3.5 rounded-[2px] transition-colors duration-[180ms]",
          isOn ? "bg-accent" : "bg-border",
        )}
      />
      {label}
    </Key>
  );
}

export function SearchBar({ onEnter }: { onEnter: () => void }) {
  const { t } = useTranslation();
  const { entries, tags, audio, serverAudio } = useDiary();
  const search = useStore(ui, (s) => s.search);
  const isDropped = useStore(chrome, (s) => s.isSearchDropped);
  const asked = useStore(chrome, (s) => s.searchAsked);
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
  const [shown, shownGone] = useLastOpen(
    found === null
      ? null
      : t("search.found", { count: playable.length, length: formatDuration(length) }),
  );
  const field = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isDropped) return;
    field.current?.focus();
    const isElsewhere = (event: MouseEvent) =>
      !(event.target instanceof Node && bar.current?.contains(event.target) === true);
    const fold = () => {
      chromeActions.dropSearch(false);
      field.current?.blur();
    };
    let began = false;
    const down = (event: MouseEvent) => {
      // No release is told of a press that drags the window, and there is no card under it. The
      // bar's own empty edge is such a part too.
      if (isDragRegion(event.target)) fold();
      else began = isElsewhere(event);
    };
    // Folded on the way up, not down: the list slides as the tags go, and a click must end on the
    // card it began on. A text selected past the field's end is not a click elsewhere.
    const up = (event: MouseEvent) => {
      if (began && isElsewhere(event)) fold();
    };
    window.addEventListener("mousedown", down, { capture: true });
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousedown", down, { capture: true });
      window.removeEventListener("mouseup", up);
    };
  }, [isDropped, asked]);
  return (
    <div ref={bar} className="shrink-0 border-b border-border bg-surface">
      <div {...dragRegion} className="flex h-[52px] items-center px-5">
        <div
          className={clsx(
            "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-control border bg-card px-2.5 transition-[border-color,opacity] duration-150",
            isDropped ? "border-accent" : "border-border",
            isRecording && "opacity-50",
          )}
          // A click anywhere in the field is a click in it.
          onMouseDown={(e) => {
            if (isRecording) return;
            // The keyboard stays in the field, or goes to it.
            if (e.target !== field.current) e.preventDefault();
            if ((e.target as HTMLElement).closest("button") !== null) return;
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
              // Return that ends a word being composed (Japanese, say) is not for the search.
              if (e.nativeEvent.isComposing) return;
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
          {/* One place at the end of the field: the shortcut while nothing is looked for, then how
              much was found and the key that empties the field. */}
          <span className="relative flex h-full shrink-0 items-center justify-end">
            <span
              className={clsx(
                // Faded out it still lies over the cross.
                "pointer-events-none absolute right-0 text-caption text-muted transition-opacity duration-150",
                found !== null && "opacity-0",
              )}
            >
              {t("search.shortcut")}
            </span>
            {shown !== null && (
              <span
                inert={found === null}
                className={clsx(
                  "flex animate-[fade_150ms_ease-out] items-center gap-1.5 transition-opacity duration-150",
                  found === null && "opacity-0",
                )}
                onTransitionEnd={(e) => {
                  if (e.target === e.currentTarget && found === null) shownGone();
                }}
              >
                <span className="font-mono text-caption tabular-nums text-muted">{shown}</span>
                <button
                  type="button"
                  aria-label={t("search.clear")}
                  onClick={() => searchActions.look({ ...search, text: "", tags: [] })}
                  // The cross itself, not its plate, stands as far from the edge as the lens does.
                  className="-mr-[5px] flex size-6 items-center justify-center rounded-control text-muted transition-colors duration-150 hover:bg-sunken hover:text-ink"
                >
                  <X className="size-3.5" strokeWidth={2.4} />
                </button>
              </span>
            )}
          </span>
        </div>
      </div>
      <div
        aria-hidden={!isDropped}
        inert={!isDropped}
        // The field keeps the keyboard while the pointer picks.
        onMouseDown={(e) => e.preventDefault()}
        // In the flow, over nothing: what is found stays in sight while it is looked for.
        className={clsx(
          "grid transition-[grid-template-rows,opacity] duration-[180ms] ease-out",
          isDropped ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div className="flex flex-col px-5 pb-2.5 pt-0.5">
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
            {/* Where to look is a question only once there is a text to look for. */}
            <div
              inert={search.text.trim() === ""}
              className={clsx(
                "grid transition-[grid-template-rows] duration-[180ms] ease-out",
                search.text.trim() === "" ? "grid-rows-[0fr]" : "grid-rows-[1fr]",
              )}
            >
              <div className="overflow-hidden">
                <div className="flex items-center gap-2 pt-2">
                  <span className="text-caption text-muted">{t("search.lookIn")}</span>
                  <LookIn label={t("search.name")} field="inName" />
                  <LookIn label={t("search.note")} field="inNote" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
