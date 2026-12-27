import { cardHeight } from "@repo/core";

/** The lines of an entry's card at the system's normal text size: its name, its tags, its note. */
const NAME_LINE = 20;
export const TAG_LINE = 20;
const NOTE_LINE = 16;
/** Above and below everything, and between two lines. */
const PADDING = 8;
const GAP = 4;

/** What is on the card, and how large the system draws text (1 is normal). */
interface OnCard {
  hasTagLine: boolean;
  textScale: number;
}

/** What the name, the tags and the gaps around them take from the note. */
const aboveNote = ({ hasTagLine, textScale }: OnCard): number =>
  PADDING + NAME_LINE * textScale + GAP + (hasTagLine ? TAG_LINE * textScale + GAP : 0) + PADDING;

/**
 * How tall an entry's card is: as tall as the recording is long, and always tall enough for
 * its name, its tags and one line of its note.
 */
export function cardHeightFor(durationMs: number, card: OnCard & { hasNote: boolean }): number {
  const needed = aboveNote(card) + (card.hasNote ? NOTE_LINE * card.textScale : -GAP);
  return Math.max(cardHeight(durationMs), Math.ceil(needed));
}

/**
 * How many lines of its note an entry's card has room for. The note stands right under
 * the name (under the tags, when there are any), so a taller card, a longer recording,
 * shows more of it. Never fewer than one: a note is never hidden altogether. One line is
 * given up when the card's state stands in its bottom corner.
 */
export function noteLines(card: OnCard & { height: number; hasState: boolean }): number {
  const lines = Math.floor((card.height - aboveNote(card)) / (NOTE_LINE * card.textScale));
  return Math.max(1, lines - (card.hasState ? 1 : 0));
}
