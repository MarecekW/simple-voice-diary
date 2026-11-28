// The name an entry's audio has outside the app, when it is shared or saved: the same as in
// the server's export. A copy of apps/server/src/export/file-names.ts (the server cannot
// take core's TypeScript sources); spec/rules/file-names.json holds the copies to the same answers.
import { localParts } from "../time/calendar";

/** A title is cut to this many code points: a cut by UTF-16 units can split a character in two. */
const TITLE_CODE_POINTS = 60;

/** A title as a safe file-name part: letters, digits, space, dash and underscore only. */
function sanitizeFileName(title: string | null): string {
  const spaced = (title ?? "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} _-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cleaned = Array.from(spaced).slice(0, TITLE_CODE_POINTS).join("").trim();
  return cleaned === "" ? "untitled" : cleaned;
}

/** `2026-11-10_08-00_Morning`: the entry's local date and time, and its title. */
export function audioFileBase(entry: {
  title: string | null;
  pinnedAt: string;
  pinnedTz: string;
}): string {
  const { date, time } = localParts(entry.pinnedAt, entry.pinnedTz);
  return `${date}_${time.replace(":", "-")}_${sanitizeFileName(entry.title)}`;
}
