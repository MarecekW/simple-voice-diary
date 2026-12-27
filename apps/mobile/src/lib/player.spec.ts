// The player's queue: what plays after what, and when it stops. The audio player, the
// files and the phone are stand-ins; a "finished" report is sent by hand.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as PlayerModule from "./player";

type Listener = (status: {
  playing?: boolean;
  isLoaded?: boolean;
  isBuffering?: boolean;
  didJustFinish?: boolean;
  currentTime: number;
  duration: number;
}) => void;
class FakeAudio {
  volume = 1;
  listener: Listener | undefined;
  source: unknown;
  play = vi.fn();
  pause = vi.fn();
  replace = vi.fn((source: unknown) => {
    this.source = source;
  });
  seekTo = vi.fn(async () => undefined);
  setPlaybackRate = vi.fn();
  setActiveForLockScreen = vi.fn();
  clearLockScreenControls = vi.fn();
  addListener(_event: string, listener: Listener): void {
    this.listener = listener;
  }
}
let players: FakeAudio[] = [];
/** What `playback.json` holds. */
let saved: { text: string | undefined };

vi.mock("expo-audio", () => ({
  createAudioPlayer: () => {
    const audio = new FakeAudio();
    players.push(audio);
    return audio;
  },
}));
vi.mock("expo-file-system", () => ({
  File: class {
    uri = "file:///playback.json";
    get exists(): boolean {
      return saved.text !== undefined;
    }
    create(): void {
      saved.text = "";
    }
    writeSync(text: string): void {
      saved.text = text;
    }
    delete(): void {
      saved.text = undefined;
    }
    textSync(): string {
      return saved.text ?? "";
    }
  },
  Paths: { document: "/documents" },
}));
vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItem: () => null,
  setItem: () => undefined,
}));
vi.mock("react-native-reanimated", () => ({
  Easing: { linear: (x: number) => x },
  makeMutable: <T>(value: T) => ({ value }),
  withTiming: <T>(value: T) => value,
}));
vi.mock("~/lib/api", () => ({ CLIENT_VERSION: "0.0.0" }));
vi.mock("~/lib/session", () => ({ getSession: () => null }));
vi.mock("~/lib/lock-screen-art", () => ({ lockScreenArt: async () => "file:///art.png" }));
vi.mock("~/lib/step-sounds", () => ({ STEP_SOUNDS: { entry: 1, day: 2, silence: 3 } }));
vi.mock("~/lib/engine", () => ({ syncStatus: () => ({ reach: "ok" }) }));
vi.mock("~/lib/engine/audio-files", () => {
  const file = (id: string) => ({ exists: true, size: 10, uri: `file:///${id}.m4a` });
  return {
    cacheDirectory: () => ({ exists: true }),
    cachedFile: file,
    captureFile: file,
    setDiaryAudioMode: async () => undefined,
  };
});

type Player = typeof PlayerModule;
let player: Player;
const item = (id: string, day = "2026-11-11") => ({
  id,
  stored: true,
  day,
  loudnessLufs: null,
  title: id,
  subtitle: "",
});
/** Lets a step of the queue (loading, the pause between entries) run to its end. */
const step = (): Promise<unknown> => vi.advanceTimersByTimeAsync(3000);
/** The entry being played reports that it has ended. */
const finish = (): void =>
  players[0]?.listener?.({ didJustFinish: true, currentTime: 5, duration: 5 });
const report = (seconds: number): void =>
  players[0]?.listener?.({ currentTime: seconds, duration: 20 });

beforeEach(async () => {
  vi.useFakeTimers();
  players = [];
  saved = { text: undefined };
  vi.resetModules();
  player = await import("./player");
  // No sound between entries: the pause is still there.
  player.applySettings({
    transitionSounds: false,
    transitionSoundVolume: 0.5,
    loudnessMatching: true,
    playbackGapMs: 1000,
  });
});

describe("the player's queue", () => {
  it("plays the entries in order and stops after the last", async () => {
    player.play([item("a"), item("b")]);
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "playing", entryId: "a", count: 2 });
    finish();
    // The next entry is named at once, and heard after the pause.
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "loading", entryId: "b" });
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({
      status: "playing",
      entryId: "b",
      position: 2,
    });
    finish();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "idle", entryId: undefined });
  });

  it("stops after the entry when the next one is not to follow by itself", async () => {
    player.setAutoplay(false);
    player.play([item("a"), item("b")]);
    await step();
    finish();
    await step();
    expect(player.getPlayerSnapshot().status).toBe("idle");
  });

  it("stops after an entry that is held in front, and goes on again once it is let go", async () => {
    player.play([item("a"), item("b"), item("c")]);
    await step();
    player.setInFront(true);
    finish();
    await step();
    expect(player.getPlayerSnapshot().status).toBe("idle");

    player.setInFront(false);
    player.play([item("a"), item("b")]);
    await step();
    finish();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "playing", entryId: "b" });
  });

  it("goes on to the day after only when asked to, and never after an entry played for itself", async () => {
    const following = vi.fn(() => [item("next-1", "2026-11-12"), item("next-2", "2026-11-12")]);
    player.setFollowingDay(following);
    player.play([item("a")]);
    await step();
    finish();
    await step();
    expect(player.getPlayerSnapshot().status).toBe("idle");
    expect(following).not.toHaveBeenCalled();

    player.setAutoplayDays(true);
    player.play([item("a")]);
    await step();
    finish();
    await step();
    expect(following).toHaveBeenCalledWith("a");
    expect(player.getPlayerSnapshot()).toMatchObject({
      status: "playing",
      entryId: "next-1",
      count: 3,
    });

    player.play([item("a")], { alone: true });
    await step();
    finish();
    await step();
    expect(player.getPlayerSnapshot().status).toBe("idle");
  });

  it("NEXT plays the step, and from a day's last entry goes into the next day, whatever the settings", async () => {
    const following = vi.fn(() => [item("next-1", "2026-11-12")]);
    player.setFollowingDay(following);
    player.setAutoplay(false);
    player.play([item("a")]);
    await step();
    player.next();
    // As if the entry had ended: the next one is named at once, and heard after the step.
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "loading", entryId: "next-1" });
    await step();
    expect(following).toHaveBeenCalledWith("a");
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "next-1", count: 2 });

    player.play([item("a")], { alone: true });
    await step();
    player.next();
    await step();
    expect(player.getPlayerSnapshot().status).toBe("idle");
  });

  it("goes back to the start of an entry, or from its first seconds to the entry before", async () => {
    player.play([item("a"), item("b")]);
    await step();
    player.next();
    await step();
    expect(player.getPlayerSnapshot().entryId).toBe("b");
    report(10);
    player.previous();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "b", status: "playing" });
    report(1);
    player.previous();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "a", status: "playing" });
    // At the very first entry there is nothing before it: it starts again.
    report(1);
    player.previous();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "a", status: "playing" });
  });

  it("keeps the speed chosen while nothing plays, for what plays next", async () => {
    player.setRate(1.5);
    player.play([item("a")]);
    await step();
    expect(player.getPlayerSnapshot().rate).toBe(1.5);
    expect(players[0]?.setPlaybackRate).toHaveBeenLastCalledWith(1.5, "high");
  });

  it("says what the player does when something outside pauses or resumes it", async () => {
    player.play([item("a")]);
    await step();
    const state = (playing: boolean, isBuffering = false): void =>
      players[0]?.listener?.({ playing, isLoaded: true, isBuffering, currentTime: 1, duration: 5 });
    // Buffering for a moment is not a pause.
    state(false, true);
    expect(player.getPlayerSnapshot().status).toBe("playing");
    // The lock screen's pause, or a call.
    state(false);
    expect(player.getPlayerSnapshot().status).toBe("paused");
    // Its play, or the call ending.
    state(true);
    expect(player.getPlayerSnapshot().status).toBe("playing");
  });

  it("lets nothing play while nothing is meant to", async () => {
    player.play([item("a")]);
    await step();
    finish();
    await step();
    expect(player.getPlayerSnapshot().status).toBe("idle");
    const pauses = players[0]?.pause.mock.calls.length ?? 0;
    // A media key starts the finished player again.
    players[0]?.listener?.({ playing: true, isLoaded: true, currentTime: 0, duration: 5 });
    expect(players[0]?.pause.mock.calls.length).toBe(pauses + 1);
    expect(player.getPlayerSnapshot().status).toBe("idle");
  });

  it("waits, loaded, when PAUSE is pressed while an entry is loading", async () => {
    player.play([item("a")]);
    player.pause();
    await step();
    expect(player.getPlayerSnapshot().status).toBe("paused");
    expect(players[0]?.play).not.toHaveBeenCalled();
    player.resume();
    expect(player.getPlayerSnapshot().status).toBe("playing");
  });
});

describe("the step between two entries", () => {
  /** Promises settle; no timer moves. */
  const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
  /** The player of the step's sound: made at the first step, after the entries' player. */
  const sound = (): FakeAudio => {
    const tones = players[1];
    if (tones === undefined) throw new Error("no step was played");
    return tones;
  };
  const heard = (seconds: number, playing = true): void =>
    sound().listener?.({ playing, currentTime: seconds, duration: 6 });

  beforeEach(async () => {
    player.play([item("a"), item("b")]);
    await step();
    finish();
    await settle();
  });

  it("plays on by itself, unless PAUSE was pressed in it", () => {
    expect(player.playsOn()).toBe(true);
    player.pause();
    expect(player.playsOn()).toBe(false);
  });

  it("ends when its sound has played the pause, with no timer", async () => {
    expect(sound().play).toHaveBeenCalled();
    heard(0.5);
    await settle();
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "loading", entryId: "b" });
    heard(1);
    await settle();
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "playing", entryId: "b" });
    // The sound is let go of only once the entry plays.
    expect(sound().pause).toHaveBeenCalled();
  });

  it("does not take reports from before its sound began for its own", async () => {
    heard(5, false);
    await settle();
    expect(player.getPlayerSnapshot().status).toBe("loading");
  });

  it("waits out a pause from outside and goes on when the sound does", async () => {
    heard(0.4);
    heard(0.6, false);
    await settle();
    expect(player.getPlayerSnapshot().status).toBe("loading");
    heard(1);
    await settle();
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "playing", entryId: "b" });
  });

  it("does not take the sound back from an app that took it for good", async () => {
    heard(0.4);
    heard(0.6, false);
    // Back in the front (or a second after the step was due): the fallback ends the step.
    await vi.advanceTimersByTimeAsync(3000);
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "paused", entryId: "b" });
    expect(players[0]?.play).toHaveBeenCalledTimes(1);
  });

  it("ends at once on PAUSE, with the next entry loaded and waiting", async () => {
    player.pause();
    // Silent from the press, not from when the next entry is loaded.
    expect(sound().pause).toHaveBeenCalled();
    await settle();
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "paused", entryId: "b" });
  });

  it("ends on STOP", async () => {
    player.stop();
    await settle();
    expect(player.getPlayerSnapshot().status).toBe("idle");
    heard(1);
    await settle();
    expect(player.getPlayerSnapshot().status).toBe("idle");
  });
});

describe("with no pause and no sound between entries", () => {
  it("goes straight on to the next entry", async () => {
    player.applySettings({
      transitionSounds: false,
      transitionSoundVolume: 0.5,
      loudnessMatching: true,
      playbackGapMs: 0,
    });
    player.play([item("a"), item("b")]);
    await step();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "playing", entryId: "b" });
    expect(players).toHaveLength(1);
  });

  it("plays what a search found to its end, whatever follows the day", async () => {
    player.setFollowingDay(() => [item("tomorrow")]);
    player.setAutoplayDays(true);
    player.play([item("a"), item("b", "2026-12-01")], { alone: true, source: "walk" });
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ source: "walk", position: 1, count: 2 });
    finish();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "b", source: "walk" });
    player.next();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ status: "idle", source: undefined });
  });

  it("forgets the search when something else is played", async () => {
    player.play([item("a")], { alone: true, source: "walk" });
    await step();
    player.play([item("b")]);
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "b", source: undefined });
  });

  it("passes over an entry deleted since the queue was made, but plays a deleted one by itself", async () => {
    player.setIsDeleted((id) => id === "b");
    player.play([item("a"), item("b"), item("c")]);
    await step();
    finish();
    await step();
    expect(player.getPlayerSnapshot().entryId).toBe("c");
    player.play([item("b")], { alone: true });
    await step();
    expect(player.getPlayerSnapshot().entryId).toBe("b");
  });

  it("goes back past a deleted entry", async () => {
    player.setIsDeleted((id) => id === "b");
    player.play([item("a"), item("b"), item("c")]);
    await step();
    player.next();
    await step();
    expect(player.getPlayerSnapshot().entryId).toBe("c");
    player.previous();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "a", status: "playing" });
  });

  it("starts the next entry at its beginning when the one to go on with was deleted", async () => {
    player.setIsDeleted((id) => id === "a");
    player.play([item("a"), item("b")], { elapsedMs: 600_000 });
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "b", status: "playing" });
    expect(players[0]?.seekTo).not.toHaveBeenCalled();
  });

  it("starts the next entry at its beginning when NEXT is pressed while the one to go on with loads", async () => {
    player.play([item("a"), item("b")], { elapsedMs: 600_000 });
    player.next();
    await step();
    expect(player.getPlayerSnapshot()).toMatchObject({ entryId: "b", status: "playing" });
    expect(players[0]?.seekTo).not.toHaveBeenCalled();
  });

  it("remembers what a search found, to go on with it after a restart", async () => {
    player.play([item("a"), item("b")], { alone: true, source: "walk" });
    await step();
    report(7);
    player.pause();
    vi.resetModules();
    const restarted = await import("./player");
    expect(restarted.savedPlayback()).toMatchObject({
      ids: ["a", "b"],
      alone: true,
      source: "walk",
    });
  });
});
