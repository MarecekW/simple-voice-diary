// A copy of packages/core/src/sync/tag-names.ts: the server is built with tsc and cannot take
// core's TypeScript sources. spec/rules/tag-names.json holds both copies to the same answers.

/** Display form of a tag as typed: NFC, trimmed, inner whitespace collapsed. */
export function tagDisplayName(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/gu, " ");
}

/**
 * A tag's identity: the display form in Unicode lower case. Diacritics are
 * kept, so "Ľubo" and "Lubo" are different tags. Shared cases: spec/rules/tag-names.json.
 */
export function normalizeTagName(raw: string): string {
  return tagDisplayName(raw).toLowerCase();
}
