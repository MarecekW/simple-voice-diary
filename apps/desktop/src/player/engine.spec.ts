import { describe, expect, it } from "vitest";

import { type Output, Player, type PlayItem, type PlaySource } from "./engine";

/** Stands in for the two `<audio>` elements and says what was asked of them. */
class FakeOutput implements Output {
  onFinished = () => undefined;
  onTime = (_seconds: number) => undefined;
  log: string[] = [];
  volume = 1;
  at = 0;
  position() {
    return this.at;
  }
  load(url: string) {
    this.log.push(`load ${url}`);
    return Promise.resolve(10);
  }
  play(rate: number) {
    this.log.push(`play ${String(rate)}`);
  }
  pause() {
    this.log.push("pause");
  }
  seek(seconds: number) {
    this.log.push(`seek ${String(seconds)}`);
    return Promise.resolve();
  }
  setRate(rate: number) {
    this.log.push(`rate ${String(rate)}`);
  }
  setVolume(volume: number) {
    this.volume = volume;
  }
  step(kind: string, untilMs: number, _volume: number, withSound: boolean) {
    this.log.push(`step ${kind} ${String(untilMs)} ${withSound ? "sound" : "silence"}`);
    return Promise.resolve();
  }
  stopStep() {
    // nothing to stop in a stand-in
  }
}

const item = (id: string, day = "2026-11-27", loudnessLufs: number | null = null): PlayItem => ({
  id,
  day,
  loudnessLufs,
  title: id,
  subtitle: day,
});

const settle = () => new Promise((done) => setTimeout(done, 0));

function setup(
  options: {
    sources?: Record<string, PlaySource | null>;
    following?: PlayItem[];
    deleted?: string[];
    stored?: Record<string, string>;
  } = {},
) {
  const output = new FakeOutput();
  const stored = new Map(Object.entries(options.stored ?? {}));
  const player = new Player(output, {
    sourceOf: (i) => {
      const given = options.sources?.[i.id];
      return Promise.resolve(
        given === undefined ? { url: `stored/${i.id}`, seekable: true } : given,
      );
    },
    followingDay: () => options.following ?? [],
    isDeleted: (id) => options.deleted?.includes(id) ?? false,
    settings: () => ({
      transitionSounds: true,
      transitionSoundVolume: 0.5,
      loudnessMatching: true,
      playbackGapMs: 1000,
    }),
    stored: { get: (k) => stored.get(k) ?? null, set: (k, v) => stored.set(k, v) },
    publish: () => undefined,
  });
  return { player, output, stored };
}

describe("the player", () => {
  it("plays a queue in order, with the step's sound between two entries", async () => {
    const { player, output } = setup();
    player.play([item("a"), item("b")]);
    await settle();
    expect(player.state).toMatchObject({ status: "playing", entryId: "a", position: 1, count: 2 });
    output.onFinished();
    await settle();
    expect(player.state.entryId).toBe("b");
    expect(output.log).toContain("step entry 1000 sound");
    output.onFinished();
    await settle();
    expect(player.state.status).toBe("idle");
  });

  it("makes the step longer, with the day's sound, when the next entry is of another day", async () => {
    const { player, output } = setup();
    player.play([item("a", "2026-11-26"), item("b", "2026-11-27")]);
    await settle();
    output.onFinished();
    await settle();
    expect(output.log).toContain("step day 1750 sound");
  });

  it("stops at the end of an entry with autoplay off, and remembers that on this computer", async () => {
    const { player, output, stored } = setup();
    player.setAutoplay(false);
    expect(stored.get("player.autoplay")).toBe("off");
    player.play([item("a"), item("b")]);
    await settle();
    output.onFinished();
    await settle();
    expect(player.state.status).toBe("idle");
  });

  it("NEXT plays the step between entries, as if the entry had ended", async () => {
    const { player, output } = setup();
    player.play([item("a"), item("b")]);
    await settle();
    player.next();
    await settle();
    expect(player.state.entryId).toBe("b");
    expect(output.log).toContain("step entry 1000 sound");
  });

  it("NEXT on a day's last entry goes into the next day, with the day's sound", async () => {
    const { player, output } = setup({ following: [item("c", "2026-11-28")] });
    player.play([item("a")]);
    await settle();
    player.next();
    await settle();
    expect(player.state).toMatchObject({ entryId: "c", count: 2 });
    expect(output.log).toContain("step day 1750 sound");
  });

  it("NEXT on an entry played for itself ends playback", async () => {
    const { player } = setup({ following: [item("c", "2026-11-28")] });
    player.play([item("a")], { alone: true });
    await settle();
    player.next();
    await settle();
    expect(player.state.status).toBe("idle");
  });

  it("goes on into the next day only when asked to", async () => {
    const plain = setup({ following: [item("c", "2026-11-28")] });
    plain.player.play([item("a")]);
    await settle();
    plain.output.onFinished();
    await settle();
    expect(plain.player.state.status).toBe("idle");

    const days = setup({
      following: [item("c", "2026-11-28")],
      stored: { "player.autoplayDays": "on" },
    });
    days.player.play([item("a")]);
    await settle();
    days.output.onFinished();
    await settle();
    expect(days.player.state).toMatchObject({ entryId: "c", count: 2 });
  });

  it("plays an entry alone with nothing after it, whatever the days setting", async () => {
    const { player, output } = setup({
      following: [item("c", "2026-11-28")],
      stored: { "player.autoplayDays": "on" },
    });
    player.play([item("a")], { alone: true });
    await settle();
    output.onFinished();
    await settle();
    expect(player.state.status).toBe("idle");
  });

  it("passes over an entry whose audio cannot be had, and says so until one plays", async () => {
    const { player } = setup({ sources: { a: null } });
    player.play([item("a"), item("b")]);
    await settle();
    expect(player.state).toMatchObject({ entryId: "b", missedAt: null });

    const alone = setup({ sources: { a: null } });
    alone.player.play([item("a")]);
    await settle();
    expect(alone.player.state.status).toBe("idle");
    expect(alone.player.state.missedAt).not.toBeNull();
  });

  it("pauses where playback is, not where it was last reported", async () => {
    const { player, output } = setup();
    player.play([item("a")]);
    await settle();
    output.onTime(1);
    output.at = 1.24;
    player.pause();
    expect(player.state).toMatchObject({ status: "paused", elapsed: 1.24 });
  });

  it("holds an entry paused when PAUSE came while it loaded", async () => {
    const { player, output } = setup();
    player.play([item("a")]);
    player.pause();
    await settle();
    expect(player.state.status).toBe("paused");
    expect(output.log).not.toContain("play 1");
    player.resume();
    expect(player.state.status).toBe("playing");
  });

  it("goes back to the start of an entry after a few seconds, else to the one before", async () => {
    const { player, output } = setup();
    player.play([item("a"), item("b")], { from: 1 });
    await settle();
    output.onTime(5);
    player.previous();
    await settle();
    expect(player.state.entryId).toBe("b");
    player.previous();
    await settle();
    expect(player.state.entryId).toBe("a");
  });

  it("keeps the speed for the next entries", async () => {
    const { player, output } = setup();
    player.setRate(1.5);
    player.play([item("a")]);
    await settle();
    expect(output.log).toContain("play 1.5");
  });

  it("turns a loud entry down and leaves a quiet one", async () => {
    const loud = setup();
    loud.player.play([item("a", "2026-11-27", -10)]);
    await settle();
    expect(loud.output.volume).toBeLessThan(1);
    const quiet = setup();
    quiet.player.play([item("a", "2026-11-27", -30)]);
    await settle();
    expect(quiet.output.volume).toBe(1);
  });

  it("does not skip through a capture made here, and takes its length from the diary", async () => {
    const { player } = setup({
      sources: { a: { url: "captures/a.aac", seekable: false, knownSeconds: 12 } },
    });
    player.play([item("a")]);
    await settle();
    expect(player.state).toMatchObject({ seekable: false, duration: 12 });
    player.forward(5);
    player.seek(4);
    expect(player.state.elapsed).toBe(0);
  });

  it("moves the playhead under the pointer and jumps only when it is let go", async () => {
    const { player, output } = setup();
    player.play([item("a")]);
    await settle();
    player.scrub(4);
    player.scrub(99);
    expect(player.state.scrubbing).toBeCloseTo(9.8);
    expect(output.log.some((l) => l.startsWith("seek"))).toBe(false);
    player.endScrub();
    expect(player.state).toMatchObject({ scrubbing: null, elapsed: 9.8 });
    expect(output.log).toContain("seek 9.8");
  });

  it("past the end of a playing entry is the next one", async () => {
    const { player } = setup();
    player.play([item("a"), item("b")]);
    await settle();
    player.forward(15);
    await settle();
    expect(player.state.entryId).toBe("b");
  });

  it("plays what a search found to its end, whatever follows the day", async () => {
    const { player, output } = setup({
      following: [item("tomorrow")],
      stored: { "player.autoplayDays": "on" },
    });
    player.play([item("a"), item("b", "2026-12-01")], { alone: true, source: "walk" });
    await settle();
    expect(player.state).toMatchObject({ source: "walk", position: 1, count: 2 });
    output.onFinished();
    await settle();
    expect(player.state).toMatchObject({ entryId: "b", source: "walk", position: 2 });
    player.next();
    await settle();
    expect(player.state).toMatchObject({ status: "idle", source: null });
  });

  it("forgets the search when something else is played", async () => {
    const { player } = setup();
    player.play([item("a")], { alone: true, source: "walk" });
    await settle();
    player.play([item("b")]);
    await settle();
    expect(player.state).toMatchObject({ entryId: "b", source: null });
  });

  it("passes over an entry deleted since the queue was made, but plays a deleted one by itself", async () => {
    const { player, output } = setup({ deleted: ["b"] });
    player.play([item("a"), item("b"), item("c")]);
    await settle();
    output.onFinished();
    await settle();
    expect(player.state.entryId).toBe("c");
    player.play([item("b")], { alone: true });
    await settle();
    expect(player.state.entryId).toBe("b");
  });

  it("goes back past a deleted entry, and starts again when there is none before it", async () => {
    const deleted = ["b"];
    const { player } = setup({ deleted });
    player.play([item("a"), item("b"), item("c")]);
    await settle();
    player.next();
    await settle();
    expect(player.state.entryId).toBe("c");
    player.previous();
    await settle();
    expect(player.state).toMatchObject({ entryId: "a", status: "playing" });
    deleted.push("a");
    player.next();
    await settle();
    player.previous();
    await settle();
    expect(player.state).toMatchObject({ entryId: "c", status: "playing" });
  });
});
