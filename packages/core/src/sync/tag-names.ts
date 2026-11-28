/** Display form of a tag as typed: NFC, trimmed, inner whitespace collapsed. */
export function tagDisplayName(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/gu, " ");
}

/**
 * A tag's identity: the display form in Unicode lower case. Diacritics are
 * kept. The server and the desktop app's Rust engine implement the same rule; all three are tested
 * against spec/rules/tag-names.json.
 */
export function normalizeTagName(raw: string): string {
  return tagDisplayName(raw).toLowerCase();
}
