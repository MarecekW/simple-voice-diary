// The player's output in the web view: one `<audio>` for the entry and a second for the step
// between entries, so the pause is a setting of its own and its sound can be off. The step is
// timed by how far its sound has played, the step's sound padded with silence or silence alone,
// never by a timer: a hidden window slows timers, not sound.
import type { Output } from "./engine";

/** The step's sounds: the deck's two, and silence for a step without sound. */
export interface StepSounds {
  entry: string;
  day: string;
  silence: string;
}

/** Should the sound's reports never come, the step ends this long after it should have. */
const STEP_SLACK_MS = 1000;
const SEEK_TIMEOUT_MS = 3000;

function once(element: HTMLMediaElement, names: string[], timeoutMs: number): Promise<void> {
  return new Promise((done) => {
    const finish = () => {
      clearTimeout(timer);
      for (const name of names) element.removeEventListener(name, finish);
      done();
    };
    const timer = setTimeout(finish, timeoutMs);
    for (const name of names) element.addEventListener(name, finish);
  });
}

/** How long after playback begins the web view's position can be trusted, in seconds. */
export const TRUSTED_AFTER = 0.8;

/**
 * Where playback that began at `from` is, for the eye. WebKit counts on from the moment it is
 * told to play, a few tenths of a second before the sound comes, then waits for the sound or, on
 * a pause, goes back to it. So the position leaves the start slowly and catches up within
 * `TRUSTED_AFTER` (at speed 2, twice as far into the entry): it neither stops nor jumps back.
 */
export function shownPosition(from: number, reported: number, rate = 1): number {
  const moved = reported - from;
  const eased = TRUSTED_AFTER * rate;
  if (moved <= 0 || moved >= eased) return reported;
  return from + (moved * moved) / eased;
}

export class WebOutput implements Output {
  onFinished = () => undefined;
  onTime = (_seconds: number) => undefined;
  private readonly entry = new Audio();
  private readonly sound = new Audio();
  private playing = false;
  /** Where the entry was when it last began to play, or was sought to. */
  private from = 0;
  /** The speed then: a change of speed on the way must not move the place shown. */
  private fromRate = 1;
  private endStep: (() => void) | null = null;

  constructor(private readonly sounds: StepSounds) {
    this.entry.preload = "auto";
    // Speech stays speech at other speeds.
    this.entry.preservesPitch = true;
    this.entry.addEventListener("ended", () => {
      this.playing = false;
      this.onFinished();
    });
    this.entry.addEventListener("timeupdate", () => {
      if (this.playing) this.onTime(this.position());
    });
    this.sound.preload = "auto";
  }

  /** Where the entry is now, for the counters that are drawn every frame. */
  position(): number {
    return shownPosition(this.from, this.entry.currentTime, this.fromRate);
  }

  async load(url: string): Promise<number> {
    this.entry.src = url;
    this.entry.load();
    await once(this.entry, ["loadedmetadata", "error"], 10_000);
    const seconds = this.entry.duration;
    return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  }

  play(rate: number): void {
    this.playing = true;
    this.from = this.entry.currentTime;
    this.fromRate = rate;
    this.entry.playbackRate = rate;
    this.entry.preservesPitch = true;
    void this.entry.play().catch(() => {
      this.playing = false;
    });
  }

  pause(): void {
    this.playing = false;
    this.entry.pause();
  }

  async seek(seconds: number): Promise<void> {
    this.from = Math.max(0, seconds);
    this.fromRate = this.entry.playbackRate;
    this.entry.currentTime = this.from;
    await once(this.entry, ["seeked", "error"], SEEK_TIMEOUT_MS);
  }

  setRate(rate: number): void {
    if (this.playing) this.entry.playbackRate = rate;
  }

  setVolume(volume: number): void {
    this.entry.volume = Math.max(0, Math.min(1, volume));
  }

  step(kind: "entry" | "day", untilMs: number, volume: number, withSound: boolean): Promise<void> {
    this.stopStep();
    const sound = this.sound;
    sound.src = withSound ? this.sounds[kind] : this.sounds.silence;
    sound.volume = Math.max(0, Math.min(1, volume));
    return new Promise((done) => {
      const end = () => {
        clearTimeout(fallback);
        sound.removeEventListener("timeupdate", heard);
        sound.removeEventListener("ended", end);
        if (this.endStep === end) this.endStep = null;
        sound.pause();
        done();
      };
      const heard = () => {
        if (sound.currentTime * 1000 >= untilMs) end();
      };
      const fallback = setTimeout(end, untilMs + STEP_SLACK_MS);
      this.endStep = end;
      sound.addEventListener("timeupdate", heard);
      sound.addEventListener("ended", end);
      // A sound that cannot play leaves the step to the fallback.
      void sound.play().catch(() => undefined);
    });
  }

  stopStep(): void {
    this.endStep?.();
    this.sound.pause();
  }
}
