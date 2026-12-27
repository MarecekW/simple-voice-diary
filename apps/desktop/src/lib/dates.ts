// Dates as the app writes them: this computer's zone, a clock for "today" and the now line, and day
// names in the system's language.
import { deviceZone, type LocalDate, localParts } from "@repo/core";
import { useEffect, useState } from "react";

/** The current time, refreshed every 30 s: day headings and "today" follow the clock. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

let dayFormat: Intl.DateTimeFormat | undefined;

/** "Wed, Nov 11" for a local date, in the system's language. */
export function formatDay(date: LocalDate): string {
  dayFormat ??= new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const at = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(at.getTime()) ? date : dayFormat.format(at);
}

/** A moment's time of day on this computer, `HH:mm`, as entries show theirs. */
export function formatTime(at: number): string {
  return localParts(at, deviceZone()).time;
}
