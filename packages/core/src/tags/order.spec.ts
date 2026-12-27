import { describe, expect, it } from "vitest";

import { inOrder, moved, placeOf } from "./order";

describe("inOrder", () => {
  it("puts the named first, keeps the others, and brings in no tag the entry lacks", () => {
    expect(inOrder(["a", "b", "c", "d"], ["d", "x", "b", "d"])).toEqual(["d", "b", "a", "c"]);
    expect(inOrder(["a", "b"], [])).toEqual(["a", "b"]);
  });
});

describe("moved", () => {
  it("moves one item and leaves the others in their order", () => {
    expect(moved(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moved(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(moved(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
});

describe("placeOf", () => {
  const rows = [40, 40, 80, 40];
  it("takes a neighbour's place once more than half of it is covered", () => {
    expect(placeOf(rows, 0, 20)).toBe(0);
    expect(placeOf(rows, 0, 21)).toBe(1);
    expect(placeOf(rows, 3, -41)).toBe(2);
  });
  it("counts each row passed by its own height", () => {
    expect(placeOf(rows, 1, 40)).toBe(1);
    expect(placeOf(rows, 1, 41)).toBe(2);
    expect(placeOf(rows, 0, 40 + 80 + 21)).toBe(3);
  });
  it("stops at the ends", () => {
    expect(placeOf(rows, 1, -500)).toBe(0);
    expect(placeOf(rows, 1, 900)).toBe(3);
    expect(placeOf([], 0, 10)).toBe(0);
  });
});
