// The order of an entry's tags, and moving one to another place as its row is dragged.

/** The entry's tags with those in `order` first; those it does not name follow as they stood. */
export function inOrder(tags: readonly string[], order: readonly string[]): string[] {
  const has = new Set(tags);
  return [...new Set([...order.filter((name) => has.has(name)), ...tags])];
}

/** The list with the item at `from` moved to `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * Where the row at `from` stands after being dragged `by`: it takes a neighbour's place once it
 * covers more than half of it. `heights` are the rows' own, in the order they have at rest.
 */
export function placeOf(heights: readonly number[], from: number, by: number): number {
  "worklet";
  const step = by < 0 ? -1 : 1;
  let left = Math.abs(by);
  let to = from;
  for (let next = from + step; next >= 0 && next < heights.length; next += step) {
    const height = heights[next] ?? 0;
    if (left <= height / 2) break;
    left -= height;
    to = next;
  }
  return to;
}
