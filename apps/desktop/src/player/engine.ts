// Playback of a queue of entries, one after another, with a pause (and the deck's sound) between
// them, on the phone's rules (`@repo/core`'s `gainFor` and `stepMs`). The step is timed by how far
// its sound has played, not by a timer, so a hidden window does not stall it. Louder entries are
// turned down; nothing is turned up, and the stored audio is never modified.
import { gainFor, type PlaybackPrefs, stepMs } from "@repo/core";

import type { PlayerState } from "./state";

export interface PlayItem {
  id: string;
  /** The entry's local date, to know when playback crosses into another day. */
  day: string;
  /** The server's loudness measurement, when it has one. */
  loudnessLufs: number | null;
  /** What Now Playing shows: the entry's name, and its day and time. */
  title: string;
  subtitle: string;
}

/**
 * A file to play an entry from. The capture made here is a raw AAC stream, which engines can
 * neither skip through reliably nor measure: its length comes from the diary instead.
 */
export interface PlaySource {
  url: string;
  seekable: boolean;
  /** The length the diary knows, in seconds, for a file the engine cannot measure. */
  knownSeconds?: number;
}

/** What makes the sound. The real one is two `<audio>` elements; tests use a stand-in. */
export interface Output {
  /** Called when the loaded file has played to its end. */
  onFinished: () => void;
  /** Called while playing, with the position in seconds. */
  onTime: (seconds: number) => void;
  /** Loads a file and says how long it is, in seconds (0 when unknown). */
  load(url: string): Promise<number>;
  play(rate: number): void;
  pause(): void;
  /** Where the loaded file is now, in seconds. */
  position(): number;
  seek(seconds: number): Promise<void>;
  setRate(rate: number): void;
  setVolume(volume: number): void;
  /**
   * The step between two entries: the deck's sound (or silence) on the second element,
   * resolved once it has played `untilMs`.
   */
  step(kind: "entry" | "day", untilMs: number, volume: number, withSound: boolean): Promise<void>;
  stopStep(): void;
}

export interface PlayerDeps {
  /** Finds the file for an entry: the stored copy (fetched if need be), else the capture. */
  sourceOf: (item: PlayItem) => Promise<PlaySource | null>;
  /** Asked, at the end of a day, for the day that follows the entry just played. */
  followingDay: (lastId: string) => PlayItem[];
  /** Asked before each entry of a longer queue: one deleted since the queue was made is passed over. */
  isDeleted: (id: string) => boolean;
  settings: () => PlaybackPrefs;
  /** Where the two autoplay switches are kept, on this computer. */
  stored: { get(key: string): string | null; set(key: string, value: string): void };
  /** The state as it changes. */
  publish: (state: PlayerState) => void;
}

/** Back at least this far into an entry goes to its start, else to the entry before. */
const BACK_RESTARTS_AFTER = 3;
/** How long the display says that an entry could not be played. */
const MISSED_SHOWN_MS = 6000;
const AUTOPLAY_KEY = "player.autoplay";
const AUTOPLAY_DAYS_KEY = "player.autoplayDays";

export class Player {
  state: PlayerState;
  private queue: PlayItem[] = [];
  private index = -1;
  /** Changes whenever playback is started or stopped, so a slow load cannot start a stale queue. */
  private run = 0;
  private alone = false;
  private startAt = 0;
  private holdWhenLoaded = false;
  /** Jumps asked of the output and not yet done. */
  private seeks = 0;

  constructor(
    private readonly output: Output,
    private readonly deps: PlayerDeps,
  ) {
    this.state = {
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
      autoplay: deps.stored.get(AUTOPLAY_KEY) !== "off",
      autoplayDays: deps.stored.get(AUTOPLAY_DAYS_KEY) === "on",
    };
    output.onFinished = () => this.finished();
    output.onTime = (seconds) => {
      // Not while the pointer holds the playhead or a jump is under way: the output would
      // report the old place for a moment and the counter would flick back.
      if (this.state.status !== "playing" || this.state.scrubbing !== null || this.seeks > 0) {
        return;
      }
      this.set({ elapsed: seconds });
    };
  }

  private set(change: Partial<PlayerState>): void {
    this.state = { ...this.state, ...change };
    this.deps.publish(this.state);
  }

  /** The item being played, for the display and Now Playing. */
  get current(): PlayItem | undefined {
    return this.queue[this.index];
  }

  /** How far the entry being loaded has been fetched, from whoever fetches it. */
  reportFetched(entryId: string, share: number): void {
    if (this.state.status !== "loading" || this.state.entryId !== entryId) return;
    this.set({ fetched: share });
  }

  /** Starts playing these entries in order, replacing whatever was playing. */
  play(
    items: PlayItem[],
    options: { from?: number; at?: number; alone?: boolean; source?: string } = {},
  ): void {
    if (items.length === 0) return;
    this.run += 1;
    this.alone = options.alone ?? false;
    this.holdWhenLoaded = false;
    this.output.pause();
    this.output.stopStep();
    this.queue = items;
    this.index = (options.from ?? 0) - 1;
    this.startAt = options.at ?? 0;
    this.set({
      count: items.length,
      source: options.source ?? null,
      status: "loading",
      elapsed: 0,
      duration: 0,
    });
    void this.advance(this.run);
  }

  pause(): void {
    if (this.state.status === "loading") {
      this.holdWhenLoaded = true;
      return;
    }
    if (this.state.status !== "playing") return;
    // The last report can be a quarter of a second old: the place would jump back to it.
    const elapsed = this.seeks > 0 ? this.state.elapsed : this.output.position();
    this.output.pause();
    this.set({ status: "paused", elapsed });
  }

  resume(): void {
    this.holdWhenLoaded = false;
    if (this.state.status !== "paused") return;
    this.output.play(this.state.rate);
    this.set({ status: "playing" });
  }

  stop(): void {
    this.run += 1;
    this.holdWhenLoaded = false;
    this.output.pause();
    this.output.stopStep();
    this.queue = [];
    this.index = -1;
    this.set({
      status: "idle",
      entryId: null,
      position: 0,
      count: 0,
      source: null,
      elapsed: 0,
      duration: 0,
      seekable: false,
      scrubbing: null,
    });
  }

  /**
   * NEXT: on to the next entry as if this one had ended, with the step's pause and sound
   * between them (as the settings have it); from a day's last entry, into the next day: it was
   * asked for by hand. A deleted entry played for itself has no next.
   */
  next(): void {
    if (this.state.status === "idle") return;
    this.restart();
    void this.advance(this.run, { after: true, byHand: true });
  }

  /**
   * Goes back, as the key of any player does: a few seconds into an entry, to its start; at
   * its start, to the entry before.
   */
  previous(): void {
    if (this.state.status === "idle") return;
    this.restart();
    const back = this.index;
    this.index = Math.max(-1, this.index - (this.state.elapsed > BACK_RESTARTS_AFTER ? 1 : 2));
    void this.advance(this.run, { back });
  }

  private restart(): void {
    this.run += 1;
    // A place to go on from was for the entry that was loading.
    this.startAt = 0;
    this.holdWhenLoaded = false;
    this.output.pause();
    this.output.stopStep();
  }

  /** Keeps a speed for this and the following entries. */
  setRate(rate: number): void {
    this.set({ rate });
    this.output.setRate(rate);
  }

  setAutoplay(on: boolean): void {
    this.set({ autoplay: on });
    this.deps.stored.set(AUTOPLAY_KEY, on ? "on" : "off");
  }

  setAutoplayDays(on: boolean): void {
    this.set({ autoplayDays: on });
    this.deps.stored.set(AUTOPLAY_DAYS_KEY, on ? "on" : "off");
  }

  /** Goes back a few seconds in the entry being played. */
  rewind(seconds: number): void {
    this.seek(this.state.elapsed - seconds);
  }

  /**
   * Goes on a few seconds. Past the end of a playing entry is the next entry; a paused one
   * stays paused, at its end.
   */
  forward(seconds: number): void {
    const { seekable, duration, status, elapsed } = this.state;
    if (!seekable || duration <= 0 || (status !== "playing" && status !== "paused")) return;
    if (elapsed + seconds < duration) this.seek(elapsed + seconds);
    else if (status === "playing") this.next();
    else this.seek(duration);
  }

  /**
   * The pointer drags the playhead: shown at once, sought only when it is let go, so a drag
   * is one jump and not a hundred.
   */
  scrub(seconds: number): void {
    const { seekable, duration, status } = this.state;
    if (!seekable || duration <= 0 || (status !== "playing" && status !== "paused")) return;
    // Short of the very end: dragging to the edge is not "this entry is over".
    this.set({ scrubbing: Math.max(0, Math.min(seconds, duration - 0.2)) });
  }

  endScrub(): void {
    const target = this.state.scrubbing;
    if (target === null) return;
    this.set({ scrubbing: null });
    this.seek(target);
  }

  /** Moves the playhead, where the file allows it. */
  seek(seconds: number): void {
    const { seekable, duration, status } = this.state;
    if (!seekable || (status !== "playing" && status !== "paused")) return;
    const target = Math.max(0, Math.min(seconds, duration > 0 ? duration : seconds));
    this.set({ elapsed: target });
    this.seeks += 1;
    void this.output.seek(target).finally(() => {
      this.seeks -= 1;
    });
  }

  private finished(): void {
    if (this.state.status !== "playing") return;
    if (this.state.autoplay) void this.advance(this.run, { after: true });
    else this.stop();
  }

  /**
   * Plays the next entry of the queue that has audio; ends when there is none left. `byHand`:
   * NEXT was pressed, which goes into the next day whatever "next day" is set to. `back`: BACK was
   * pressed at this place in the queue, so one that cannot be played is passed over toward the start.
   */
  private async advance(
    forRun: number,
    {
      after = false,
      byHand = false,
      back,
    }: { after?: boolean; byHand?: boolean; back?: number } = {},
  ): Promise<void> {
    const left = this.current;
    const passOver = () => {
      this.startAt = 0;
      if (back === undefined) return;
      if (this.index > 0) this.index -= 2;
      else {
        // Nothing before it can be played: the one it went back from starts again.
        this.index = back - 1;
        back = undefined;
      }
    };
    while (forRun === this.run) {
      const previous = this.current;
      this.index += 1;
      const intoNextDay = byHand || this.state.autoplayDays;
      if (this.index >= this.queue.length && previous && intoNextDay && !this.alone) {
        // The day is over: on to the day after it, if that was asked for and there is one.
        const more = this.deps.followingDay(previous.id);
        if (more.length > 0) {
          this.queue = [...this.queue, ...more];
          this.set({ count: this.queue.length });
        }
      }
      const item = this.current;
      if (item === undefined) {
        this.stop();
        return;
      }
      if (this.queue.length > 1 && this.deps.isDeleted(item.id)) {
        passOver();
        continue;
      }
      this.set({
        status: "loading",
        entryId: item.id,
        position: this.index + 1,
        elapsed: 0,
        duration: 0,
        seekable: false,
        scrubbing: null,
        fetched: null,
      });
      // The pause marks the step from one entry to the next; the next one loads meanwhile.
      const found = this.deps.sourceOf(item);
      if (after && left) {
        const kind = left.day === item.day ? "entry" : "day";
        const prefs = this.deps.settings();
        const untilMs = stepMs(kind, prefs);
        if (untilMs > 0) {
          await this.output.step(
            kind,
            untilMs,
            prefs.transitionSoundVolume,
            prefs.transitionSounds,
          );
        }
      }
      const source = await found;
      if (forRun !== this.run) return;
      if (source === null) {
        // Its audio is not here and could not be fetched: said, then on to the next.
        const now = Date.now();
        this.set({ fetched: null, missedAt: now });
        setTimeout(() => {
          if (this.state.missedAt === now) this.set({ missedAt: null });
        }, MISSED_SHOWN_MS);
        after = false;
        passOver();
        continue;
      }
      await this.start(item, source, forRun);
      return;
    }
  }

  /** Loads the file and starts it (or leaves it paused, if PAUSE came while it loaded). */
  private async start(item: PlayItem, source: PlaySource, forRun: number): Promise<void> {
    this.output.stopStep();
    this.output.setVolume(gainFor(item.loudnessLufs, this.deps.settings().loudnessMatching));
    const measured = await this.output.load(source.url);
    if (forRun !== this.run) return;
    this.set({
      duration: source.seekable ? measured : (source.knownSeconds ?? measured),
      seekable: source.seekable,
    });
    if (this.startAt > 0 && source.seekable) {
      this.set({ elapsed: this.startAt });
      await this.output.seek(this.startAt);
    }
    this.startAt = 0;
    if (forRun !== this.run) return;
    if (this.holdWhenLoaded) {
      this.holdWhenLoaded = false;
      this.set({ status: "paused" });
    } else {
      this.output.play(this.state.rate);
      this.set({ status: "playing", fetched: null, missedAt: null });
    }
  }
}
