// The player's state and what it can be asked. The views read `player` and call `playback`;
// `startPlayer` fills in how (the queue, the timed pause, the transition sounds, the loudness gain).
import { createStore } from "../lib/store";

export type PlayerStatus = "idle" | "loading" | "playing" | "paused";

export interface PlayerState {
  status: PlayerStatus;
  /** The entry being played. */
  entryId: string | null;
  /** Its place in the queue, from 1, and the queue's length. */
  position: number;
  count: number;
  /** What was searched for, when the queue is what a search found. */
  source: string | null;
  /** Seconds into the entry, and its length once known (0 before). */
  elapsed: number;
  duration: number;
  seekable: boolean;
  /** Where the pointer holds the playhead while it is dragged along the seek bar. */
  scrubbing: number | null;
  /** How far the entry's copy has been fetched, 0 to 1, while it is fetched to be played. */
  fetched: number | null;
  /** When an entry was last passed over because its audio could not be had. */
  missedAt: number | null;
  /** The speed chosen (1 = normal), for this and the following entries. */
  rate: number;
  /** When an entry ends, go on to the next of the queue; when a day ends, to the next day. */
  autoplay: boolean;
  autoplayDays: boolean;
}

export const player = createStore<PlayerState>({
  status: "idle",
  entryId: null,
  position: 0,
  count: 0,
  source: null,
  elapsed: 0,
  duration: 0,
  seekable: false,
  scrubbing: null,
  fetched: null,
  missedAt: null,
  rate: 1,
  autoplay: true,
  autoplayDays: false,
});

/** What the views ask of playback; never while recording (nothing plays into a microphone). */
export interface Playback {
  /** A click on an entry: from it to the end of its day, or through what the search found; on the one in the player, pause or go on. */
  playOrPause(entryId: string): void;
  /** Return on the selected entry: from its start. A deleted entry plays for itself. */
  playFromStart(entryId: string): void;
  /** PLAY with nothing in the player: what the search found, else the latest day, from its start. */
  playLatest(): void;
  /** The PLAY/PAUSE key and Space: pause, go on, or with nothing loaded what `playLatest` plays. */
  playPause(): void;
  /** One entry for itself (Recently deleted): nothing follows it. */
  playAlone(entryId: string): void;
  playNextDay(): void;
  playRandomDay(): void;
  pause(): void;
  resume(): void;
  stop(): void;
  next(): void;
  previous(): void;
  setRate(rate: number): void;
  rewind(seconds: number): void;
  forward(seconds: number): void;
  scrub(seconds: number): void;
  endScrub(): void;
  seek(seconds: number): void;
  setAutoplay(on: boolean): void;
  setAutoplayDays(on: boolean): void;
  /** Where the entry is this moment, in seconds, for what is drawn every frame. */
  livePosition(): number;
}

const nothing = () => undefined;

/** Filled in by `startPlayer`; until then a call does nothing. The panel has its own few (`relay.ts`). */
export const playback: Playback = {
  playOrPause: nothing,
  playFromStart: nothing,
  playLatest: nothing,
  playPause: nothing,
  playAlone: nothing,
  playNextDay: nothing,
  playRandomDay: nothing,
  pause: nothing,
  resume: nothing,
  stop: nothing,
  next: nothing,
  previous: nothing,
  setRate: nothing,
  rewind: nothing,
  forward: nothing,
  scrub: nothing,
  endScrub: nothing,
  seek: nothing,
  setAutoplay: nothing,
  setAutoplayDays: nothing,
  livePosition: () => 0,
};
