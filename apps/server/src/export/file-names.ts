// The name an entry's audio has outside the app: in the export, and when an app shares or
// saves one. Copied in packages/core/src/text/file-names.ts (the server is built with tsc and
// cannot take core's TypeScript sources); spec/rules/file-names.json holds both to the same answers.

/** A title is cut to this many code points: a cut by UTF-16 units can split a character in two. */
const TITLE_CODE_POINTS = 60;

/** Local wall-clock parts of an instant in a zone, for file names and headings. */
export function localParts(instant: string, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "00";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

/** A title as a safe file-name part: letters, digits, space, dash and underscore only. */
export function sanitizeFileName(title: string | null): string {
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

/** `audio/2026-11-10_08-00_Morning.m4a` per entry, with a numeric suffix when two would collide. */
export function audioFileNames(
  list: { id: string; title: string | null; pinnedAt: string; pinnedTz: string }[],
): Map<string, string> {
  const taken = new Set<string>();
  const names = new Map<string, string>();
  for (const e of list) {
    const base = audioFileBase(e);
    // Check against the names actually handed out: a title may itself end in "_2".
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
    taken.add(name);
    names.set(e.id, `audio/${name}.m4a`);
  }
  return names;
}
