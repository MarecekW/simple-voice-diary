// Finding entries by their tags and by text in their names and notes, on the device. Every
// tag asked for must be there, and every word; capitals and accents do not matter.
import type { Entry } from "../sync/vector";
import { placeEntry } from "../time/calendar";
import { newestFirst } from "../time/timeline";

export type SearchQuery = {
  /** Normalized tag names. */
  tags: readonly string[];
  text: string;
  /** Where the text is looked for. */
  inName: boolean;
  inNote: boolean;
};

export const NO_SEARCH: SearchQuery = { tags: [], text: "", inName: true, inNote: true };

export function isSearching(query: SearchQuery): boolean {
  return query.tags.length > 0 || query.text.trim() !== "";
}

/** Turns one of the places to look in on or off; the last one stays on. */
export function toggleField(query: SearchQuery, field: "inName" | "inNote"): SearchQuery {
  const next = { ...query, [field]: !query[field] };
  return next.inName || next.inNote ? next : query;
}

export function toggleTag(query: SearchQuery, name: string): SearchQuery {
  return {
    ...query,
    tags: query.tags.includes(name) ? query.tags.filter((t) => t !== name) : [...query.tags, name],
  };
}

/** `text` without capitals and accents, and where in the original each unit of it came from. */
function fold(text: string): { folded: string; from: number[] } {
  let folded = "";
  const from: number[] = [];
  let at = 0;
  for (const char of text) {
    const plain = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    from.push(...Array<number>(plain.length).fill(at));
    folded += plain;
    at += char.length;
  }
  return { folded, from };
}

const wordsOf = (text: string): string[] => fold(text).folded.split(/\s+/u).filter(Boolean);

/** A stretch of a text: from, and up to but not including. */
export type Range = readonly [from: number, to: number];

/** Where the words of `query` stand in `text`, in order and never overlapping, to be marked. */
export function hitsIn(text: string, query: string): Range[] {
  const { folded, from } = fold(text);
  const found: [number, number][] = [];
  for (const word of wordsOf(query)) {
    for (let i = folded.indexOf(word); i >= 0; i = folded.indexOf(word, i + word.length))
      found.push([from[i] ?? 0, from[i + word.length] ?? text.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const hits: [number, number][] = [];
  for (const hit of found) {
    const last = hits.at(-1);
    if (last !== undefined && hit[0] <= last[1]) last[1] = Math.max(last[1], hit[1]);
    else hits.push(hit);
  }
  return hits;
}

/** The entries that match, in the order they came. Never a deleted one. */
export function searchEntries<E extends Entry>(entries: readonly E[], query: SearchQuery): E[] {
  const words = wordsOf(query.text);
  return entries.filter((entry) => {
    if (entry.deletedAt !== null) return false;
    if (!query.tags.every((tag) => entry.tags.includes(tag))) return false;
    if (words.length === 0) return true;
    const name = query.inName ? fold(entry.title ?? "").folded : "";
    const note = query.inNote ? fold(entry.note ?? "").folded : "";
    return words.every((word) => name.includes(word) || note.includes(word));
  });
}

/** How many of the entries found have each tag: what is left when that tag is asked for too. */
export function tagCounts(found: readonly Entry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of found)
    for (const tag of entry.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return counts;
}

/**
 * The ids to play from what was found, oldest first: the list from its bottom to its top.
 * From `fromId` on when one is given; nothing when that one is not among them. Notes pinned
 * to the future are not played.
 */
export function foundQueue(found: readonly Entry[], now: number, fromId?: string): string[] {
  const ids = found
    .map((entry) => placeEntry(entry, now))
    .filter((p) => !p.future)
    .sort(newestFirst)
    .reverse()
    .map((p) => p.entry.id);
  if (fromId === undefined) return ids;
  const index = ids.indexOf(fromId);
  return index < 0 ? [] : ids.slice(index);
}

/** This far into a note a hit is still in sight on a card. */
const IN_SIGHT = 30;

/** A note as a card shows it: from just before its first hit, when that is far into it. */
export function noteFrom(note: string, query: string): string {
  const first = hitsIn(note, query)[0]?.[0] ?? 0;
  if (first <= IN_SIGHT) return note;
  const start = note.lastIndexOf(" ", first - 10) + 1;
  return `…${note.slice(start)}`;
}

/** What was looked for, in a few words, for the player's display: `workout + "river"`. */
export function searchLabel(query: SearchQuery, displayName: (tag: string) => string): string {
  const text = query.text.trim();
  return [...query.tags.map(displayName), ...(text === "" ? [] : [`"${text}"`])].join(" + ");
}
