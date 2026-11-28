// The rules for what is typed into an entry, on top of the phone's (`cleanLine`, `cleanNote` in
// @repo/core).
import { cleanLine, cleanNote } from "@repo/core";

/**
 * The text cut to at most `limit` UTF-16 units, as the server counts, never splitting a
 * character: an emoji counts two or more, as it does there.
 */
export function fitting(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let out = "";
  for (const character of text) {
    if (out.length + character.length > limit) break;
    out += character;
  }
  return out;
}

/** A name as it is saved: nothing the server would refuse, trimmed; empty is no name. */
export function savedTitle(typed: string, limit: number): string | null {
  const name = fitting(cleanLine(typed).trim(), limit);
  return name === "" ? null : name;
}

/** A note as it is saved: one of only spaces is none; anything else is kept as typed. */
export function savedNote(typed: string, limit: number): string | null {
  const note = typed.trim() === "" ? "" : fitting(cleanNote(typed), limit);
  return note === "" ? null : note;
}
