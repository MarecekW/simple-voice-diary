import { describe, expect, it } from "vitest";
import {
  IDLE,
  recordReducer,
  type RecordEvent,
  type RecordEffect,
  type RecordState,
} from "./gesture";

function run(events: RecordEvent[]): { state: RecordState; effects: RecordEffect[] } {
  let state = IDLE;
  const effects: RecordEffect[] = [];
  for (const event of events) {
    const next = recordReducer(state, event);
    state = next.state;
    if (next.effect !== undefined) effects.push(next.effect);
  }
  return { state, effects };
}

describe("the record key", () => {
  it("records while held and saves on release, with no confirmation", () => {
    const { state, effects } = run([
      { type: "press", at: 1000 },
      { type: "release", at: 4200 },
    ]);
    expect(effects).toEqual([{ type: "start" }, { type: "save", durationMs: 3200 }]);
    expect(state.phase).toBe("idle");
  });

  it("does nothing useful for a tap: the recording is discarded as too short", () => {
    const { effects } = run([
      { type: "press", at: 1000 },
      { type: "release", at: 1300 },
    ]);
    expect(effects).toEqual([
      { type: "start" },
      { type: "discard", reason: "tooShort", durationMs: 300 },
    ]);
  });

  it("lights the lock on the way up and locks when the finger lets go there, not before", () => {
    let { state, effects } = run([
      { type: "press", at: 0 },
      { type: "move", dx: 4, dy: -60, at: 800 },
    ]);
    expect(state).toMatchObject({ phase: "holding", lockArmed: true });
    // However far up: still only held.
    ({ state, effects } = run([
      { type: "press", at: 0 },
      { type: "move", dx: 6, dy: -300, at: 900 },
    ]));
    expect(state.phase).toBe("holding");
    expect(effects).toEqual([{ type: "start" }]);
    ({ state, effects } = run([
      { type: "press", at: 0 },
      { type: "move", dx: 6, dy: -95, at: 900 },
      { type: "release", at: 1000 },
      { type: "move", dx: 0, dy: 0, at: 1100 },
    ]));
    expect(effects).toEqual([{ type: "start" }, { type: "lock" }]);
    expect(state).toMatchObject({ phase: "locked", lockArmed: false });
  });

  it("does nothing on a target the finger came back from", () => {
    const { state, effects } = run([
      { type: "press", at: 0 },
      { type: "move", dx: -100, dy: 0, at: 1500 },
      { type: "move", dx: -20, dy: 0, at: 2000 },
      { type: "release", at: 2500 },
    ]);
    expect(effects.at(-1)).toEqual({ type: "save", durationMs: 2500 });
    expect(state.phase).toBe("idle");
  });

  it("stops a locked recording with a tap on the key, or cancels it with Cancel", () => {
    const locked: RecordEvent[] = [
      { type: "press", at: 0 },
      { type: "move", dx: 0, dy: -100, at: 700 },
      { type: "release", at: 800 },
    ];
    expect(run([...locked, { type: "stop", at: 60_000 }]).effects.at(-1)).toEqual({
      type: "save",
      durationMs: 60_000,
    });
    expect(run([...locked, { type: "cancel", at: 5000 }]).effects.at(-1)).toEqual({
      type: "discard",
      reason: "cancelled",
      durationMs: 5000,
    });
  });

  it("discards when the finger lets go on the trash, but not on a diagonal toward the lock", () => {
    const held = run([
      { type: "press", at: 0 },
      { type: "move", dx: -120, dy: -10, at: 2000 },
    ]);
    expect(held.state).toMatchObject({ phase: "holding", cancelArmed: true });
    expect(held.effects).toEqual([{ type: "start" }]);
    const { effects, state } = run([
      { type: "press", at: 0 },
      { type: "move", dx: -120, dy: -10, at: 2000 },
      { type: "release", at: 2100 },
    ]);
    expect(effects.at(-1)).toEqual({ type: "discard", reason: "cancelled", durationMs: 2100 });
    expect(state.phase).toBe("idle");
    const diagonal = run([
      { type: "press", at: 0 },
      { type: "move", dx: -160, dy: -50, at: 2000 },
    ]);
    expect(diagonal.state).toMatchObject({ cancelArmed: false, lockArmed: false });
  });

  it("saves and asks for the entry to be opened when the finger lets go on the pencil", () => {
    const armed = run([
      { type: "press", at: 0 },
      { type: "move", dx: 80, dy: 0, at: 1500 },
    ]);
    expect(armed.state).toMatchObject({ phase: "holding", editArmed: true, cancelArmed: false });
    expect(armed.effects).toEqual([{ type: "start" }]);
    const { state, effects } = run([
      { type: "press", at: 0 },
      { type: "move", dx: 80, dy: -5, at: 2400 },
      { type: "release", at: 2500 },
    ]);
    expect(effects.at(-1)).toEqual({ type: "save", durationMs: 2500, edit: true });
    expect(state.phase).toBe("idle");
  });

  it("keeps nothing from the pencil before there is a recording worth keeping", () => {
    const { state, effects } = run([
      { type: "press", at: 0 },
      { type: "move", dx: 150, dy: 0, at: 400 },
      { type: "release", at: 500 },
    ]);
    expect(state.phase).toBe("idle");
    expect(effects.at(-1)).toEqual({ type: "discard", reason: "tooShort", durationMs: 500 });
  });

  it("saves, not discards, when the system takes the touch away", () => {
    const { effects } = run([
      { type: "press", at: 0 },
      { type: "interrupted", at: 9000 },
    ]);
    expect(effects.at(-1)).toEqual({ type: "save", durationMs: 9000, interrupted: true });
  });

  it("has no pause: there is no event that suspends a recording", () => {
    const { state } = run([
      { type: "press", at: 0 },
      { type: "move", dx: 0, dy: -100, at: 700 },
      { type: "release", at: 800 },
      { type: "press", at: 2000 },
    ]);
    expect(state.phase).toBe("locked");
  });

  it("saves nothing for a hold under one second, so a mis-press leaves no entry", () => {
    const { effects } = run([
      { type: "press", at: 0 },
      { type: "release", at: 950 },
    ]);
    expect(effects[1]).toEqual({ type: "discard", reason: "tooShort", durationMs: 950 });
    expect(
      run([
        { type: "press", at: 0 },
        { type: "release", at: 1000 },
      ]).effects[1],
    ).toEqual({
      type: "save",
      durationMs: 1000,
    });
  });

  it("lights the trash on the way sideways, and not while the finger is going up", () => {
    const sideways = run([
      { type: "press", at: 0 },
      { type: "move", dx: -80, dy: -5, at: 500 },
    ]);
    expect(sideways.state).toMatchObject({ phase: "holding", cancelArmed: true, lockArmed: false });
    const up = run([
      { type: "press", at: 0 },
      { type: "move", dx: -80, dy: -60, at: 500 },
    ]);
    expect(up.state).toMatchObject({ cancelArmed: false, lockArmed: true });
    // The system taking the touch away on a lit target is nobody's choice: it saves.
    const taken = run([
      { type: "press", at: 0 },
      { type: "move", dx: -100, dy: 0, at: 500 },
      { type: "interrupted", at: 3000 },
    ]);
    expect(taken.effects.at(-1)).toEqual({ type: "save", durationMs: 3000, interrupted: true });
  });

  it("saves and opens the entry when the pencil is tapped on a locked recording", () => {
    const { effects, state } = run([
      { type: "press", at: 0 },
      { type: "move", dx: 0, dy: -95, at: 500 },
      { type: "release", at: 600 },
      { type: "stop", at: 9000, edit: true },
    ]);
    expect(effects.at(-1)).toEqual({ type: "save", durationMs: 9000, edit: true });
    expect(state.phase).toBe("idle");
  });

  it("keeps the very same state while the finger moves without reaching anything", () => {
    // Every new state redraws the screen; a held finger moves all the time.
    const held = recordReducer(IDLE, { type: "press", at: 0 }).state;
    const moved = recordReducer(held, { type: "move", dx: 3, dy: -4, at: 100 }).state;
    expect(moved).toBe(held);
    const armed = recordReducer(held, { type: "move", dx: 0, dy: -60, at: 200 }).state;
    expect(armed).not.toBe(held);
    expect(recordReducer(armed, { type: "move", dx: 1, dy: -61, at: 300 }).state).toBe(armed);
  });
});
