// The moment a recording becomes an entry. The recording's card stands until the saved entry
// is in the list (it arrives a moment after the recording ends), and the entry then takes
// over from it: at the card's height and in its red, gliding to its own.
import { createStore } from "../lib/store";

export interface Handover {
  entryId: string;
  startedAtMs: number;
  /** How long the recording's card was when it ended. */
  elapsedMs: number;
  /** The recording's card's height, which the entry starts from. */
  height: number;
}

export const handover = createStore<Handover | null>(null);

/** Long enough for any saved entry to arrive; a recording that was not kept is let go. */
export const HANDOVER_MS = 3000;
