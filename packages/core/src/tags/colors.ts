// The colours a tag can give its entry's card: a row of pale ones, and a row of strong ones
// that take light text. The server keeps one of these names (or none) per tag.

export const PALE_TAG_COLORS = ["sage", "sky", "lavender", "peach", "sand"] as const;
export const STRONG_TAG_COLORS = ["forest", "ocean", "violet", "rust", "gold"] as const;

export type TagColor = (typeof PALE_TAG_COLORS)[number] | (typeof STRONG_TAG_COLORS)[number];

const isTagColor = (color: string | null): color is TagColor =>
  ([...PALE_TAG_COLORS, ...STRONG_TAG_COLORS] as readonly (string | null)[]).includes(color);

/**
 * The colour of an entry's card: that of its first tag that has one, so a kind of entry (a daily
 * recap, say) can be picked out while scrolling. A colour only a newer version knows is passed over.
 */
export function cardColor(tags: readonly { color: string | null }[]): TagColor | null {
  for (const { color } of tags) if (isTagColor(color)) return color;
  return null;
}

/** Text on a strong colour is light, on a pale one dark. */
export function isStrongTagColor(color: string | null | undefined): boolean {
  return (STRONG_TAG_COLORS as readonly string[]).includes(color ?? "");
}
