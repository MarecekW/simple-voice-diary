// Dates on the device: its time zone, a clock that ticks for the now-line, and day names.
import type { LocalDate } from "@repo/core";
import { useEffect, useState } from "react";

/** The current time, refreshed often enough for a now-line and "today" (every 30 s). */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const asDate = (date: LocalDate): Date => new Date(`${date}T00:00:00.000Z`);

const formatters = new Map<string, Intl.DateTimeFormat>();
/** Building a formatter is slow; each kind is built once per language. */
function formatterFor(
  language: string,
  kind: "day" | "dayYear" | "short" | "shortYear",
): Intl.DateTimeFormat {
  const key = `${language}|${kind}`;
  let found = formatters.get(key);
  if (found === undefined) {
    found = new Intl.DateTimeFormat(language, {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      ...(kind === "day" || kind === "dayYear" ? { weekday: "short" } : {}),
      ...(kind === "dayYear" || kind === "shortYear" ? { year: "numeric" } : {}),
    });
    formatters.set(key, found);
  }
  return found;
}
const sameYear = (a: LocalDate, b: LocalDate): boolean => a.slice(0, 4) === b.slice(0, 4);

/** "Wed 11 Nov", with the year when it is not `today`'s. */
export function formatDay(date: LocalDate, today: LocalDate, language: string): string {
  return formatterFor(language, sameYear(date, today) ? "day" : "dayYear").format(asDate(date));
}

/** "Nov 11", with the year when it is not `today`'s: short enough for the deck's display. */
export function formatShortDate(date: LocalDate, today: LocalDate, language: string): string {
  return formatterFor(language, sameYear(date, today) ? "short" : "shortYear").format(asDate(date));
}

/** Milliseconds since `since`, refreshed every second; 0 when there is nothing to time. */
export function useElapsed(since: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return since === undefined ? 0 : Math.max(0, now - since);
}
