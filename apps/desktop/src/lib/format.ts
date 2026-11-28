// How counters and speeds are written. Sizes are `@repo/core`'s `formatSize`; days and times of
// day are in `dates.ts`.
/** `mm:ss.cc`: the hundredths make the counter look alive, as on a tape deck. */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds * 100));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 6000))}:${pad(Math.floor(total / 100) % 60)}.${pad(total % 100)}`;
}

/** The time of day with seconds, in the locale's form. */
export function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** A speed or a number of seconds as it reads: 1, 1.25, 0.5 (JavaScript drops ".0" itself). */
export function formatRate(rate: number): string {
  return String(rate);
}
