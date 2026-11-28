/** A line of a caption (12 pt) on the card. */
const LINE = 16;

/**
 * How many lines of its note an entry's card has room for. The note stands right under
 * the name (under the tags, when there are any), so a taller card, a longer recording,
 * shows more of it. Never fewer than one: a note is never hidden altogether. One line is
 * given up when the card's state stands in its bottom corner.
 */
export function noteLines(card: {
  height: number;
  hasTagLine: boolean;
  hasState: boolean;
}): number {
  // Padding above and below (8 each), the name's line (20), and the gaps of 4 between lines.
  const above = 8 + 20 + 4 + (card.hasTagLine ? 20 + 4 : 0) + 8;
  return Math.max(1, Math.floor((card.height - above) / LINE) - (card.hasState ? 1 : 0));
}
