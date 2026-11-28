// The tag colours (`@repo/core`) as Tailwind classes.

const BACKGROUND: Record<string, string> = {
  sage: "bg-tag-sage",
  sky: "bg-tag-sky",
  lavender: "bg-tag-lavender",
  peach: "bg-tag-peach",
  sand: "bg-tag-sand",
  forest: "bg-tag-forest",
  ocean: "bg-tag-ocean",
  violet: "bg-tag-violet",
  rust: "bg-tag-rust",
  gold: "bg-tag-gold",
};

/** The background class of a tag colour; undefined for none, or one this app does not know. */
export function tagBackground(color: string | null | undefined): string | undefined {
  return color ? BACKGROUND[color] : undefined;
}
