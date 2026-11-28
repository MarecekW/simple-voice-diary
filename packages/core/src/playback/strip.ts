// The controls that rise above the deck's display while it is held. Pure, so
// the rules can be tested.
//
// The controls are a row of keys above the display: rewind steps at the left, speeds at the
// right. A hold alone does nothing, and neither does moving along the display: a key is
// chosen only while the finger has gone up onto it.
//
// Coming onto a rewind step goes back that far, once; sliding on to the left over 5, 10
// and 15 goes back 30 seconds in all. Sliding back to the right rewinds nothing. A speed is
// heard while the finger is on it and kept if the finger lets go there; let go anywhere
// else and the speed is as it was.

export type StripCell = { kind: "rewind"; seconds: number } | { kind: "rate"; rate: number };

export const STRIP_CELLS: readonly StripCell[] = [
  { kind: "rewind", seconds: 15 },
  { kind: "rewind", seconds: 10 },
  { kind: "rewind", seconds: 5 },
  { kind: "rate", rate: 1 },
  { kind: "rate", rate: 1.25 },
  { kind: "rate", rate: 1.5 },
  { kind: "rate", rate: 2 },
];

/** A finger must be this far into the next key before it counts, so an edge does not flicker. */
const STRIP_SLACK = 6;

export type StripState = {
  /** The key the finger is on; -1 while it is on the display, on none of them. */
  cell: number;
  /** The rewind steps taken during this hold, by key: they stay lit. */
  rewound: readonly number[];
};

const clampCell = (cell: number): number => Math.min(STRIP_CELLS.length - 1, Math.max(0, cell));

/** The key at a horizontal position, with no memory. */
export function cellAt(x: number, width: number): number {
  return width <= 0 ? 0 : clampCell(Math.floor((x / width) * STRIP_CELLS.length));
}

export const stripStart = (): StripState => ({ cell: -1, rewound: [] });

/**
 * The finger moved to `x`; `onKeys` says whether it is up on the row of keys or down on
 * the display. Says how far to go back now, if at all.
 */
export function stripMove(
  state: StripState,
  x: number,
  width: number,
  onKeys: boolean,
): { state: StripState; rewindSeconds: number } {
  if (!onKeys)
    return { state: state.cell === -1 ? state : { ...state, cell: -1 }, rewindSeconds: 0 };
  if (state.cell >= 0) {
    // Still on the same key, or only just over its edge.
    const size = width / STRIP_CELLS.length;
    const left = state.cell * size;
    if (x >= left - STRIP_SLACK && x < left + size + STRIP_SLACK)
      return { state, rewindSeconds: 0 };
  }
  const cell = cellAt(x, width);
  if (cell === state.cell) return { state, rewindSeconds: 0 };
  // Coming up from the display: the key arrived at. Coming from the right: every rewind
  // step newly reached on the way, even when a fast finger skips one. From the left: none.
  const reached: number[] = [];
  if (state.cell === -1) reached.push(cell);
  else for (let i = state.cell - 1; i >= cell; i -= 1) reached.push(i);
  let rewindSeconds = 0;
  const rewound = [...state.rewound];
  for (const i of reached) {
    const key = STRIP_CELLS[i];
    if (key?.kind !== "rewind") continue;
    rewindSeconds += key.seconds;
    if (!rewound.includes(i)) rewound.push(i);
  }
  return { state: { cell, rewound }, rewindSeconds };
}

/** The key the finger is on, if any. */
export const stripActive = (state: StripState): StripCell | undefined =>
  state.cell >= 0 ? STRIP_CELLS[state.cell] : undefined;

/** The speed to play at while the finger is where it is, given the speed kept before. */
export function stripRate(state: StripState, kept: number): number {
  const cell = stripActive(state);
  return cell?.kind === "rate" ? cell.rate : kept;
}
