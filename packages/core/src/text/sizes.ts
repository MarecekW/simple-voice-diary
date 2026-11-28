const UNITS = ["kB", "MB", "GB", "TB"];

/**
 * A size as both apps write it: decimal units, as macOS, iOS and Android show files, with one
 * decimal under 100 ("1.5 MB", "512 MB"). Unit symbols only, so nothing here needs translating.
 */
export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${String(Math.max(0, Math.round(bytes)))} B`;
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.95 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value.toFixed(value < 99.95 ? 1 : 0)} ${UNITS[unit] ?? ""}`;
}
