import { describe, expect, it } from "vitest";

import { createPaints, syncSince, type FinishedSync } from "./paints";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A server that answers when told to, and syncs that end when told to. */
function setUp() {
  const asked: { name: string; color: string; answer: (taken: boolean) => void }[] = [];
  const syncs: (() => void)[] = [];
  const paints = createPaints<string>({
    send: (name, color) =>
      new Promise((answer) => {
        asked.push({ name, color, answer });
      }),
    synced: () => new Promise((resolve) => syncs.push(resolve)),
  });
  const answer = async (i: number, taken: boolean) => {
    asked[i]?.answer(taken);
    await settle();
  };
  const sync = async (i: number) => {
    syncs[i]?.();
    await settle();
  };
  return { paints, asked, answer, sync };
}

describe("createPaints", () => {
  it("shows a pick at once and until a sync has brought it", async () => {
    const { paints, answer, sync } = setUp();
    void paints.paint("walk", "sky");
    expect(paints.now().get("walk")).toBe("sky");
    await answer(0, true);
    expect(paints.now().get("walk")).toBe("sky");
    await sync(0);
    expect(paints.now().has("walk")).toBe(false);
  });

  it("goes back when the server refuses", async () => {
    const { paints, answer } = setUp();
    void paints.paint("walk", "sky");
    await answer(0, false);
    expect(paints.now().has("walk")).toBe(false);
  });

  it("sends one pick at a time and only the last of those made meanwhile", async () => {
    const { paints, asked, answer } = setUp();
    void paints.paint("walk", "sky");
    void paints.paint("walk", "sand");
    void paints.paint("walk", "rust");
    expect(asked.map((a) => a.color)).toEqual(["sky"]);
    await answer(0, false);
    expect(asked.map((a) => a.color)).toEqual(["sky", "rust"]);
    expect(paints.now().get("walk")).toBe("rust");
  });

  it("keeps a newer pick when an older one's sync ends", async () => {
    const { paints, answer, sync } = setUp();
    void paints.paint("walk", "sky");
    await answer(0, true);
    void paints.paint("walk", "sage");
    await sync(0);
    expect(paints.now().get("walk")).toBe("sage");
    await answer(1, true);
    await sync(1);
    expect(paints.now().has("walk")).toBe(false);
  });

  it("keeps tags apart", async () => {
    const { paints, answer } = setUp();
    void paints.paint("walk", "sky");
    void paints.paint("work", "rust");
    await answer(0, false);
    expect([...paints.now()]).toEqual([["work", "rust"]]);
  });
});

describe("syncSince", () => {
  it("waits for a sync begun late enough, and one that got through when that is asked", async () => {
    let runs: FinishedSync[] = [{ at: 5, ok: true }];
    const listeners = new Set<() => void>();
    const end = async (run: FinishedSync) => {
      runs = [run, ...runs];
      for (const listener of listeners) listener();
      await settle();
    };
    const done: string[] = [];
    const wait = (through: boolean) =>
      syncSince(
        10,
        through,
        () => runs,
        (l) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
      );
    void wait(false).then(() => done.push("any"));
    void wait(true).then(() => done.push("through"));
    await end({ at: 9, ok: true });
    expect(done).toEqual([]);
    await end({ at: 10, ok: false });
    expect(done).toEqual(["any"]);
    await end({ at: 11, ok: true });
    expect(done).toEqual(["any", "through"]);
    expect(listeners.size).toBe(0);
  });
});
