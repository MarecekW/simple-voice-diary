import { describe, expect, it } from "vitest";
import { cellAt, stripActive, stripMove, stripRate, stripStart, STRIP_CELLS } from "./strip";

// Seven keys of 50 across 350: 15s, 10s, 5s, 1x, 1.25x, 1.5x, 2x.
const WIDTH = 350;
const mid = (cell: number): number => cell * 50 + 25;

describe("the deck's rewind and speed keys", () => {
  it("has three rewind steps at the left and four speeds at the right, and nothing between", () => {
    expect(STRIP_CELLS.map((c) => c.kind)).toEqual([
      "rewind",
      "rewind",
      "rewind",
      "rate",
      "rate",
      "rate",
      "rate",
    ]);
    expect(cellAt(-20, WIDTH)).toBe(0);
    expect(cellAt(9999, WIDTH)).toBe(6);
  });

  it("does nothing for a hold, or for moving along the display", () => {
    let state = stripStart();
    expect(stripActive(state)).toBeUndefined();
    for (const x of [mid(0), mid(3), mid(6)]) {
      const moved = stripMove(state, x, WIDTH, false);
      expect(moved.rewindSeconds).toBe(0);
      expect(moved.state).toBe(state);
      state = moved.state;
    }
    expect(stripRate(state, 1.5)).toBe(1.5);
  });

  it("chooses the key the finger goes up onto, and lets go of it when the finger comes down", () => {
    const up = stripMove(stripStart(), mid(5), WIDTH, true);
    expect(stripActive(up.state)).toEqual({ kind: "rate", rate: 1.5 });
    expect(stripRate(up.state, 1)).toBe(1.5);
    const down = stripMove(up.state, mid(5), WIDTH, false);
    expect(stripActive(down.state)).toBeUndefined();
    expect(stripRate(down.state, 1)).toBe(1);
  });

  it("goes back by the step the finger comes up onto, once", () => {
    const up = stripMove(stripStart(), mid(1), WIDTH, true);
    expect(up.rewindSeconds).toBe(10);
    expect(up.state.rewound).toEqual([1]);
    expect(stripMove(up.state, mid(1) + 5, WIDTH, true).rewindSeconds).toBe(0);
  });

  it("adds the steps up on the way left, 30 seconds in all, and none on the way back", () => {
    let state = stripMove(stripStart(), mid(3), WIDTH, true).state;
    let total = 0;
    for (const cell of [2, 1, 0]) {
      const moved = stripMove(state, mid(cell), WIDTH, true);
      total += moved.rewindSeconds;
      state = moved.state;
    }
    expect(total).toBe(30);
    expect([...state.rewound].sort()).toEqual([0, 1, 2]);
    const back = stripMove(state, mid(2), WIDTH, true);
    expect(back.rewindSeconds).toBe(0);
    // A fast finger that skips keys still passes them.
    expect(
      stripMove(stripMove(stripStart(), mid(4), WIDTH, true).state, mid(0), WIDTH, true)
        .rewindSeconds,
    ).toBe(30);
  });

  it("does not flicker at the edge between two keys", () => {
    const on = stripMove(stripStart(), mid(4), WIDTH, true).state;
    expect(stripMove(on, 5 * 50 + 3, WIDTH, true).state).toBe(on);
    expect(stripMove(on, 5 * 50 + 10, WIDTH, true).state.cell).toBe(5);
  });
});
