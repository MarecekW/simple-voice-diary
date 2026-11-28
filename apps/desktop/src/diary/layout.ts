// The whole list, worked out before anything is drawn: every line's place and height. The
// heights follow from the entries, so the list knows its full length exactly. A list that
// only measured what it had drawn would guess the rest, and its scroll bar would jump each
// time a guess was put right.
import {
  type LocalDate,
  type PlacedEntry,
  cardHeight,
  placeEntry,
  timelineItems,
} from "@repo/core";

import type { AudioFile } from "../generated/AudioFile";
import type { Entry } from "../generated/Entry";
import type { ServerAudio } from "../generated/ServerAudio";
import type { Tag } from "../generated/Tag";
import type { ChipTone } from "../ui/kit";

/** With the gap under it: 44 for the heading and 10 of air. */
export const HEADING_HEIGHT = 54;
const NOW_HEIGHT = 26;
export const END_HEIGHT = 72;
/** The gap under a card, to the next. */
export const CARD_GAP = 8;
/** What a card without a second line is lower by. */
const SPARED = 20;
/** One line of a card's note. */
export const NOTE_LINE = 16;

/** Where the recording is on its way to the server, when that is worth saying. */
export function entryChip(
  entry: Entry,
  local: AudioFile | undefined,
): { label: string; tone: ChipTone } | null {
  if (local?.state === "conflict") return { label: "entry.conflict", tone: "error" };
  if (entry.version === 0 || local?.state === "pending")
    return { label: "entry.onDeviceOnly", tone: "warn" };
  if (entry.audioStatus === "processing") return { label: "entry.processing", tone: "neutral" };
  if (entry.audioStatus === "failed") return { label: "entry.audioFailed", tone: "error" };
  return null;
}

/**
 * A card with nothing under its name (no tags, no state to tell) does without that line: on
 * a desktop more entries in view is worth more than the phone's finger room.
 */
export function hasSecondLine(placed: PlacedEntry, tags: readonly Tag[], chip: boolean): boolean {
  return tags.length > 0 || placed.recordedLater || chip;
}

/** The note, if there is anything in it. */
export function noteOf(entry: Entry): string | null {
  const note = entry.note?.trim() ?? "";
  return note === "" ? null : note;
}

/** The room above the note (padding, the name, the tags if any) and the least the note needs. */
export function cardLines(second: boolean, hasNote: boolean): { top: number; note: number } {
  return { top: 8 + 20 + (second ? 4 + 18 : 0) + 4 + 8, note: hasNote ? NOTE_LINE : 0 };
}

/**
 * How tall a card is: as tall as the recording is long (the shared rule), and always tall
 * enough for the name, the tags, and at least one line of the note.
 */
export function cardHeightOf(lengthMs: number | null, second: boolean, hasNote: boolean): number {
  const lines = cardLines(second, hasNote);
  const byLength = cardHeight(lengthMs ?? 0) - (second || hasNote ? 0 : SPARED);
  return Math.max(byLength, lines.top + lines.note);
}

/** The card of the recording after `elapsedMs`: a card without a second line. */
export function liveHeight(elapsedMs: number): number {
  return cardHeight(elapsedMs) - SPARED;
}

/** How tall the recording's card is after `elapsedMs`, with the gap under it; 0 with none. */
export function grownAfter(elapsedMs: number | null): number {
  return elapsedMs === null ? 0 : liveHeight(Math.max(0, elapsedMs)) + CARD_GAP;
}

export type Row =
  | { kind: "heading"; date: LocalDate }
  | { kind: "entry"; placed: PlacedEntry; tags: Tag[] }
  /** The card of the recording in progress. Its height grows with the clock. */
  | { kind: "live" }
  | { kind: "now" }
  | { kind: "end" };

export interface PlacedRow {
  id: string;
  index: number;
  row: Row;
  /** Where it stands with no recording in progress, and how tall it is. */
  y: number;
  height: number;
}

export interface TimelineLayout {
  rows: PlacedRow[];
  length: number;
  /** The line of the recording in progress: everything under it moves down as it grows. */
  live: number | null;
  headings: { index: number; date: LocalDate }[];
  entries: Map<string, number>;
}

/** The top of line `index`, with the recording's card `grown` tall. */
export function rowTop(layout: TimelineLayout, index: number, grown: number): number {
  const row = layout.rows[index];
  if (row === undefined) return 0;
  return row.y + (layout.live !== null && index > layout.live ? grown : 0);
}

export function rowHeight(layout: TimelineLayout, index: number, grown: number): number {
  return index === layout.live ? grown : (layout.rows[index]?.height ?? 0);
}

export function listLength(layout: TimelineLayout, grown: number): number {
  return layout.length + (layout.live === null ? 0 : grown);
}

/** The lines that reach into `from…to`. The tops only grow, so the first is found by halving. */
export function linesIn(
  layout: TimelineLayout,
  from: number,
  to: number,
  grown: number,
): PlacedRow[] {
  let low = 0;
  let high = layout.rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rowTop(layout, middle, grown) + rowHeight(layout, middle, grown) < from) low = middle + 1;
    else high = middle;
  }
  let last = low;
  while (last < layout.rows.length && rowTop(layout, last, grown) <= to) last += 1;
  return layout.rows.slice(low, last);
}

/**
 * The day at the top of the view when it is scrolled to `offset`, and how far the next day's
 * heading, coming up under it, pushes it out of the way.
 */
export function dayAt(
  layout: TimelineLayout,
  offset: number,
  grown: number,
): { date: LocalDate; push: number } | null {
  let current: LocalDate | null = null;
  let next: number | null = null;
  for (const heading of layout.headings) {
    const top = rowTop(layout, heading.index, grown);
    if (top <= offset) {
      current = heading.date;
    } else {
      next = top;
      break;
    }
  }
  if (current === null) return null;
  return { date: current, push: next === null ? 0 : Math.min(0, next - offset - HEADING_HEIGHT) };
}

/** An entry in view, where its top stood, and the time that places it in the list. */
export interface Mark {
  id: string;
  top: number;
  pinned: string;
}

/**
 * What the view keeps still while rows above it change: the entries whose tops are in view,
 * first to last. An entry that has itself moved to another time does not hold the view (the
 * list would follow it to its new day): the next one that kept its time does.
 */
export type Anchor = Mark[];

function pinnedOf(row: Row): string | null {
  return row.kind === "entry" ? `${row.placed.entry.pinnedAt} ${row.placed.entry.pinnedTz}` : null;
}

/** The entries whose tops are in the view scrolled to `offset`. */
export function anchorAt(
  layout: TimelineLayout,
  offset: number,
  viewport: number,
  grown: number,
): Anchor {
  const marks: Mark[] = [];
  for (const line of linesIn(layout, offset, offset + viewport, grown)) {
    const pinned = pinnedOf(line.row);
    const top = rowTop(layout, line.index, grown);
    if (pinned !== null && top >= offset) marks.push({ id: line.id, top, pinned });
  }
  return marks;
}

/**
 * How far the view must move for the first entry of `anchor` still at its time to stand where
 * it stood; 0 if there is none.
 */
export function anchorShift(layout: TimelineLayout, anchor: Anchor, grown: number): number {
  for (const mark of anchor) {
    const index = layout.entries.get(mark.id);
    const row = index === undefined ? undefined : layout.rows[index];
    if (index === undefined || row === undefined || pinnedOf(row.row) !== mark.pinned) continue;
    return rowTop(layout, index, grown) - mark.top;
  }
  return 0;
}

export interface LayoutInput {
  entries: readonly Entry[];
  tags: readonly Tag[];
  audio: readonly AudioFile[];
  serverAudio: Readonly<Record<string, ServerAudio | undefined>>;
  /** Whether a recording runs: there is always a today for it to stand in. */
  recording: boolean;
  zone: string;
  now: number;
  today: LocalDate;
}

/** How long an entry's recording is: from the recording made here, else the server's. */
export function lengthOf(
  entryId: string,
  audio: readonly AudioFile[],
  serverAudio: Readonly<Record<string, ServerAudio | undefined>>,
): number | null {
  return (
    audio.find((a) => a.entryId === entryId)?.durationMs ?? serverAudio[entryId]?.durationMs ?? null
  );
}

/** The list, laid out: the rules' items (`timelineItems`) as lines, with places and heights. */
export function layoutTimeline(input: LayoutInput): TimelineLayout {
  const { entries, recording, zone, now, today } = input;
  const tags = new Map(input.tags.map((t) => [t.name, t]));
  const audio = new Map(input.audio.map((a) => [a.entryId, a]));
  const layout: TimelineLayout = {
    rows: [],
    length: 0,
    live: null,
    headings: [],
    entries: new Map(),
  };
  let hasToday = false;
  let pastNow = !entries.some((e) => e.deletedAt === null && placeEntry(e, now).future);
  const add = (id: string, row: Row, height: number) => {
    layout.rows.push({ id, index: layout.rows.length, row, y: layout.length, height });
    layout.length += height;
  };
  const addLive = (before: LocalDate | null) => {
    if (!recording || !pastNow || hasToday || (before !== null && before >= today)) return;
    hasToday = true;
    layout.headings.push({ index: layout.rows.length, date: today });
    add(`day-${today}-live`, { kind: "heading", date: today }, HEADING_HEIGHT);
    layout.live = layout.rows.length;
    add("live", { kind: "live" }, 0);
  };
  for (const item of timelineItems(entries, zone, now)) {
    if (item.kind === "day") {
      addLive(item.date);
      layout.headings.push({ index: layout.rows.length, date: item.date });
      add(item.key, { kind: "heading", date: item.date }, HEADING_HEIGHT);
      if (pastNow && item.date === today && recording && !hasToday) {
        hasToday = true;
        layout.live = layout.rows.length;
        add("live", { kind: "live" }, 0);
      }
    } else if (item.kind === "entry") {
      const { entry } = item.placed;
      const own = entry.tags.flatMap((name) => tags.get(name) ?? []);
      const chip = entryChip(entry, audio.get(entry.id)) !== null;
      const height = cardHeightOf(
        lengthOf(entry.id, input.audio, input.serverAudio),
        hasSecondLine(item.placed, own, chip),
        noteOf(entry) !== null,
      );
      layout.entries.set(entry.id, layout.rows.length);
      add(entry.id, { kind: "entry", placed: item.placed, tags: own }, height + CARD_GAP);
    } else {
      pastNow = true;
      add("now", { kind: "now" }, NOW_HEIGHT);
    }
  }
  addLive(null);
  if (layout.rows.length > 0) add("end", { kind: "end" }, END_HEIGHT);
  return layout;
}
