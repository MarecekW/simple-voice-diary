// The state of the deck's speed-and-rewind controls, outside React like the record key's.
// In a file of its own for a reason: a gesture's callbacks are compiled as worklets, which
// take a copy of any variable of their own file they mention. They must only call functions
// that live elsewhere, as these do.
import { stripActive, stripMove, stripRate, stripStart, type StripState } from "@repo/core";
import { grip, tick } from "~/lib/haptics";
import { getPlayerSnapshot, holdRate, rewind, setRate } from "~/lib/player";

export type StripSnapshot =
  | { held: false }
  /** The display is held, and its keys are up. */
  | { held: true; at: StripState };

const REST: StripSnapshot = { held: false };
let state: StripSnapshot = REST;
const listeners = new Set<() => void>();

export const getStrip = (): StripSnapshot => state;
export function subscribeStrip(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function update(next: StripSnapshot): void {
  state = next;
  for (const listener of listeners) listener();
}

/** The display was held: its keys rise, none of them chosen. */
export function stripBegin(): void {
  grip();
  update({ held: true, at: stripStart() });
}

/** The finger is at `x` of the display's `width`, up on the keys or not. */
export function stripDrag(x: number, width: number, onKeys: boolean): void {
  if (!state.held) return;
  const moved = stripMove(state.at, x, width, onKeys);
  if (moved.state === state.at) return;
  update({ ...state, at: moved.state });
  if (moved.state.cell >= 0) tick();
  if (moved.rewindSeconds > 0) rewind(moved.rewindSeconds);
  // A speed is heard while the finger is on it.
  const cell = stripActive(moved.state);
  holdRate(cell?.kind === "rate" ? stripRate(moved.state, getPlayerSnapshot().rate) : undefined);
}

export function stripEnd(): void {
  if (!state.held) return;
  // Let go on a speed: it is kept. Anywhere else: the speed is as it was.
  const cell = stripActive(state.at);
  if (cell?.kind === "rate") setRate(cell.rate);
  else holdRate(undefined);
  update(REST);
}
