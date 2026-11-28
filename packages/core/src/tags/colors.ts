// The colours a tag can give its entry's card: a row of pale ones, and a row of strong ones
// that take light text. The server keeps one of these names (or none) per tag.

export const PALE_TAG_COLORS = ["sage", "sky", "lavender", "peach", "sand"] as const;
export const STRONG_TAG_COLORS = ["forest", "ocean", "violet", "rust", "gold"] as const;

/** Text on a strong colour is light, on a pale one dark. */
export function isStrongTagColor(color: string | null | undefined): boolean {
  return (STRONG_TAG_COLORS as readonly string[]).includes(color ?? "");
}
