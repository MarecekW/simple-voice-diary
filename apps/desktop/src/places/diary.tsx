// The diary: the whole timeline, newest first, one day after another. A click on an entry plays
// from it and selects it; the three dots and the right mouse button open what else can be done with
// it.
import { deviceZone, localParts, NO_SEARCH, toggleTag } from "@repo/core";
import { clsx } from "clsx";
import i18n from "i18next";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { debugPages } from "../debug/page";
import { EntryRow } from "../diary/entry-row";
import { HANDOVER_MS, type Handover, handover } from "../diary/handover";
import {
  type Anchor,
  HEADING_HEIGHT,
  type Row,
  type TimelineLayout,
  anchorAt,
  anchorShift,
  dayAt,
  grownAfter,
  layoutTimeline,
  liveHeight,
  linesIn,
  listLength,
  rowHeight,
  rowTop,
} from "../diary/layout";
import { entryMenu } from "../diary/menu";
import { DayHeading, EndOfList, LiveRow, NowLine } from "../diary/rows";
import { SearchBar } from "../diary/search-bar";
import type { Entry } from "../generated/Entry";
import { appState, recordingOrStarting, useAppState, useDiary } from "../lib/app-state";
import { chromeActions } from "../lib/chrome";
import { formatDay, useNow } from "../lib/dates";
import { searchActions, useFound } from "../lib/search";
import { createStore, useStore } from "../lib/store";
import { ui, uiActions } from "../lib/ui";
import { playback, player } from "../player/state";
import { Key } from "../ui/kit";

/** Wider than this a card is a ribbon; the list keeps to the left and leaves the rest. */
const LIST_WIDTH = 760;
/** How far beyond the view lines are drawn, so that scrolling never shows an empty band. */
const MARGIN = 700;
/** The view is redrawn when it has moved this far, not at every point of a scroll. */
const BAND = 300;
const DATE_TAG_HEIGHT = 26;

interface Scroll {
  offset: number;
  /** How far down the list is, 0 at the top and 1 at the bottom. */
  fraction: number;
  /** How much of the list is in view, 0 to 1: the length of the scroll bar's knob. */
  shown: number;
  viewport: number;
  isScrolling: boolean;
}

const scroll = createStore<Scroll>({
  offset: 0,
  fraction: 0,
  shown: 1,
  viewport: 900,
  isScrolling: false,
});
let rest: ReturnType<typeof setTimeout> | undefined;

/** `byUser`: false when the app moved the view itself, which is no scrolling to show. */
function moved(element: HTMLElement, byUser = true) {
  const offset = element.scrollTop;
  const room = element.scrollHeight - element.clientHeight;
  const isMove = byUser && offset !== scroll.get().offset;
  scroll.set({
    offset,
    fraction: room > 0 ? Math.min(1, Math.max(0, offset / room)) : 0,
    shown: Math.min(1, element.clientHeight / Math.max(1, element.scrollHeight)),
    viewport: element.clientHeight,
    // A list that grew under a still view (a recording at the top) has not been scrolled.
    isScrolling: isMove || scroll.get().isScrolling,
  });
  if (!isMove) return;
  clearTimeout(rest);
  rest = setTimeout(() => {
    scroll.set((s) => ({ ...s, isScrolling: false }));
  }, 900);
}

/** How long the recording in progress has run, read thirty times a second while it runs. */
function useRecordingElapsed(startedAtMs: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAtMs === null) return;
    let frame = 0;
    let last = 0;
    const tick = (at: number) => {
      if (at - last >= 1000 / 30) {
        last = at;
        setNow(Date.now());
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [startedAtMs]);
  return startedAtMs === null ? null : Math.max(0, now - startedAtMs);
}

/**
 * The day the top of the view is in, standing at the top while its entries pass under it,
 * and pushed up by the next day's heading as that one arrives.
 */
function PinnedDay({
  layout,
  grown,
  today,
}: {
  layout: TimelineLayout;
  grown: number;
  today: string;
}) {
  const offset = useStore(scroll, (s) => s.offset);
  const day = offset > 0 ? dayAt(layout, offset, grown) : null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 overflow-hidden px-5"
      style={{ height: HEADING_HEIGHT }}
    >
      {day !== null && (
        <div
          className="pointer-events-auto"
          style={{ maxWidth: LIST_WIDTH, transform: `translateY(${String(day.push)}px)` }}
        >
          <DayHeading date={day.date} today={today} />
        </div>
      )}
    </div>
  );
}

/**
 * The date at the scroll bar while the list is scrolled: which day the top of the view is
 * in. It travels with the scroll bar's knob and fades when scrolling rests.
 */
function DateTag({
  layout,
  grown,
  today,
}: {
  layout: TimelineLayout;
  grown: number;
  today: string;
}) {
  const { t } = useTranslation();
  const { offset, fraction, shown, viewport, isScrolling } = useStore(scroll);
  const day = dayAt(layout, Math.max(0, offset) + 1, grown)?.date;
  if (day === undefined) return null;
  // Level with the middle of the scroll bar's knob, which is as long as the part of the
  // list in view and travels the rest of the bar.
  const knob = Math.max(20, viewport * shown);
  const middle = fraction * (viewport - knob) + knob / 2;
  const top = Math.min(Math.max(4, middle - DATE_TAG_HEIGHT / 2), viewport - DATE_TAG_HEIGHT - 4);
  return (
    <span
      className={clsx(
        "pointer-events-none absolute right-[18px] flex items-center rounded-control border border-accent-edge bg-accent px-2.5 font-mono text-caption font-medium text-on-accent transition-opacity duration-200 ease-out",
        isScrolling ? "opacity-100" : "opacity-0",
      )}
      style={{ top, height: DATE_TAG_HEIGHT }}
    >
      {day === today ? t("day.today") : formatDay(day)}
    </span>
  );
}

function draw(
  row: Row,
  today: string,
  recording: { startedAtMs: number } | null,
  elapsed: number | null,
): ReactNode {
  switch (row.kind) {
    case "heading":
      return <DayHeading date={row.date} today={today} />;
    case "entry":
      return <EntryRow placed={row.placed} tags={row.tags} />;
    case "live":
      return recording !== null && elapsed !== null ? (
        <LiveRow startedAtMs={recording.startedAtMs} elapsedMs={elapsed} />
      ) : null;
    case "now":
      return <NowLine />;
    case "end":
      return <EndOfList />;
  }
}

export function DiaryPlace() {
  const { t } = useTranslation();
  const { entries, tags, audio, serverAudio } = useDiary();
  const found = useFound();
  const search = useStore(ui, (s) => s.search);
  const isFound = found !== null;
  const recording = useAppState((s) => s.recording);
  const hint = useAppState((s) => s.hint);
  const pending = useStore(handover);
  // The recording's card stands until the entry it became is in the list.
  const waiting =
    recording === null &&
    pending !== null &&
    !entries.some((e) => e.id === pending.entryId) &&
    hint !== "discarded" &&
    hint !== "tooShort" &&
    hint !== "failed";
  const live = recording ?? (waiting ? { startedAtMs: pending.startedAtMs } : null);
  const hasLive = live !== null;
  const now = useNow();
  const zone = deviceZone();
  const today = localParts(now, zone).date;
  const layout = useMemo(
    () =>
      layoutTimeline({
        entries: found ?? entries,
        tags,
        audio,
        serverAudio,
        recording: hasLive && found === null,
        zone,
        now,
        today,
      }),
    [found, entries, tags, audio, serverAudio, hasLive, zone, now, today],
  );
  const running = useRecordingElapsed(recording?.startedAtMs ?? null);
  const elapsed = recording !== null ? running : waiting ? pending.elapsedMs : null;

  // Where the recording stood when it ended, for the entry that takes over from it.
  const ending = useRef<Omit<Handover, "height"> | null>(null);
  useEffect(() => {
    if (recording !== null) {
      if (running !== null)
        ending.current = {
          entryId: recording.entryId,
          startedAtMs: recording.startedAtMs,
          elapsedMs: running,
        };
      return;
    }
    const ended = ending.current;
    ending.current = null;
    if (ended === null) return;
    handover.set({ ...ended, height: liveHeight(ended.elapsedMs) });
    setTimeout(() => {
      if (handover.get()?.entryId === ended.entryId) handover.set(null);
    }, HANDOVER_MS);
  }, [recording, running]);
  const grown = grownAfter(elapsed);
  const band = useStore(scroll, (s) => Math.floor(s.offset / BAND));
  const viewport = useStore(scroll, (s) => s.viewport);
  const list = useRef<HTMLDivElement>(null);

  // The list follows the player and the keyboard, but only to what is out of view: an entry
  // that starts by itself, or one reached with the arrows. A card that was clicked is in
  // view and stays where the pointer is.
  const playing = useStore(player, (s) => s.entryId);
  const selected = useStore(ui, (s) => s.selection);
  const shown = useRef({ layout, grown });
  // Before paint: a scroll event caused by holding the anchor must read this layout.
  useLayoutEffect(() => {
    shown.current = { layout, grown };
  });
  const reveal = (entryId: string) => {
    const { layout: now, grown: tall } = shown.current;
    const index = now.entries.get(entryId);
    const element = list.current;
    if (index === undefined || element === null) return;
    const top = rowTop(now, index, tall);
    const height = rowHeight(now, index, tall);
    const { offset } = scroll.get();
    // In view already, clear of the day heading at the top: left where it is.
    if (top >= offset + HEADING_HEIGHT && top + height <= offset + element.clientHeight) return;
    element.scrollTo({
      top: Math.max(0, top + height / 2 - element.clientHeight / 2),
      behavior: "smooth",
    });
  };
  useEffect(() => {
    if (playing !== null) reveal(playing);
  }, [playing]);
  useEffect(() => {
    if (selected !== null) reveal(selected);
  }, [selected]);

  // For --page: the newest entry in the inspector, or its menu open.
  useEffect(() => {
    const newest = (): Entry | undefined =>
      entries
        .filter((e) => e.deletedAt === null)
        .reduce<Entry | undefined>(
          (a, b) => (a === undefined || b.pinnedAt > a.pinnedAt ? b : a),
          undefined,
        );
    debugPages.set("entry", () => {
      const entry = newest();
      if (entry) uiActions.inspect(entry.id);
    });
    debugPages.set("search", () => {
      const tag = entries.find((e) => e.deletedAt === null && e.tags.length > 1)?.tags[0];
      if (tag === undefined) return;
      searchActions.look(toggleTag(NO_SEARCH, tag));
      playback.playLatest();
    });
    debugPages.set("find", () => {
      searchActions.open();
      const named = entries.find((e) => e.deletedAt === null && e.title !== null);
      searchActions.look({ ...NO_SEARCH, text: named?.title?.split(" ")[0] ?? "" });
    });
    debugPages.set("menu", () => {
      const entry = newest();
      const state = appState.get();
      if (entry === undefined || state === null) return;
      const top = rowTop(layout, layout.entries.get(entry.id) ?? 0, grown);
      chromeActions.open(entryMenu(entry, state, i18n.t), 420, top + 40);
    });
  }, [entries, layout, grown]);

  // Scrolled away from the top, the entry at the top of the view stays where it is while rows
  // come or grow above it (a recording starting, its card growing). At the top the new row is
  // meant to be seen, so nothing is held.
  const anchor = useRef<Anchor>([]);
  const holdAnchor = (element: HTMLElement) => {
    const { layout: now, grown: tall } = shown.current;
    anchor.current = anchorAt(now, element.scrollTop, element.clientHeight, tall);
  };
  // Something else is looked for: from the top again. Back in the whole diary: where it was left,
  // or at the top when a recording closed the search and stands there.
  const view = isFound ? JSON.stringify({ ...search, text: search.text.trim() }) : "";
  const shownView = useRef(view);
  const diaryAt = useRef(0);
  useLayoutEffect(() => {
    const element = list.current;
    if (element === null || shownView.current === view) return;
    if (shownView.current === "") diaryAt.current = scroll.get().offset;
    shownView.current = view;
    anchor.current = [];
    element.scrollTop = view === "" && !recordingOrStarting() ? diaryAt.current : 0;
    moved(element, false);
  }, [view]);
  useLayoutEffect(() => {
    const element = list.current;
    if (element === null) return;
    if (element.scrollTop > 0) {
      const shift = anchorShift(layout, anchor.current, grown);
      if (shift !== 0) {
        element.scrollTop += shift;
        moved(element, false);
      }
    }
    anchor.current = anchorAt(layout, element.scrollTop, element.clientHeight, grown);
  }, [layout, grown]);

  useEffect(() => {
    if (list.current) moved(list.current);
  }, [layout]);

  const from = band * BAND - MARGIN;
  const lines = linesIn(layout, from, from + viewport + 2 * MARGIN, grown);
  return (
    <>
      <SearchBar
        onEnter={() => {
          const first = layout.rows.find((line) => line.row.kind === "entry");
          if (first !== undefined) uiActions.select(first.id);
        }}
      />
      <div className="relative h-full min-h-0 flex-1">
        <div
          ref={list}
          className="h-full overflow-y-auto"
          onScroll={(e) => {
            moved(e.currentTarget);
            holdAnchor(e.currentTarget);
          }}
        >
          <div className="px-5">
            <div
              // Other entries are another list: it fades in, instead of its cards flying about.
              key={view}
              className="relative animate-[fade_180ms_ease-out]"
              style={{ maxWidth: LIST_WIDTH, height: Math.max(listLength(layout, grown), 1) }}
            >
              {lines.map((line) => (
                <div
                  key={line.id}
                  data-entry={line.row.kind === "entry" ? line.id : undefined}
                  className={clsx(
                    "absolute inset-x-0 overflow-visible",
                    // What moves glides, except while a recording grows: the clock moves it.
                    recording === null && "transition-[top,height] duration-[220ms] ease-out",
                  )}
                  style={{
                    top: rowTop(layout, line.index, grown),
                    height: rowHeight(layout, line.index, grown),
                  }}
                >
                  {draw(line.row, today, live, elapsed)}
                </div>
              ))}
              {layout.rows.length === 0 && (
                <div className="flex flex-col items-center gap-4 pt-[120px]">
                  <p className="text-center text-body text-muted">
                    {t(isFound ? "search.nothing" : "day.empty")}
                  </p>
                  {isFound && (
                    <Key onClick={() => searchActions.look({ ...search, text: "", tags: [] })}>
                      {t("search.clear")}
                    </Key>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
        {/* The day the view is in stays at its top, and is said again at the scroll bar. */}
        <PinnedDay layout={layout} grown={grown} today={today} />
        <DateTag layout={layout} grown={grown} today={today} />
      </div>
    </>
  );
}
