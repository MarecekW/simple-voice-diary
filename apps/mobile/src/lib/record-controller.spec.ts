// The record key's wiring: what the recorder is asked to do, in which order, and that the
// key is usable again afterwards whatever happened. The recorder, the player and the phone
// are stand-ins; the rules of the gesture itself are tested in packages/core.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ControllerModule from "./record-controller";

const recorder = {
  begin: vi.fn(async (): Promise<string> => "started"),
  finish: vi.fn(async (how: string): Promise<string> => (how === "save" ? "saved" : "discarded")),
  liveRecording: vi.fn(() => ({
    entryId: "entry-1",
    startedAt: new Date(0).toISOString(),
    timeZone: "UTC",
    owner: "o",
  })),
  onRecordingEnded: vi.fn(),
  prepare: vi.fn(async () => undefined),
};
const player = {
  playsOn: vi.fn(() => false),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
};
const openEntry = vi.fn();

vi.mock("~/lib/recorder", () => recorder);
vi.mock("~/lib/player", () => player);
vi.mock("~/lib/haptics", () => ({ done: vi.fn(), gone: vi.fn(), thump: vi.fn(), tick: vi.fn() }));
vi.mock("~/lib/cache", () => ({ tendCache: async () => undefined }));
vi.mock("~/lib/engine", () => ({ onBeforeSignOut: vi.fn() }));

type Controller = typeof ControllerModule;
let controller: Controller;
/** Lets everything that was queued run. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 300; i += 1) await Promise.resolve();
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.clearAllMocks();
  player.playsOn.mockReturnValue(false);
  recorder.begin.mockImplementation(async () => "started");
  recorder.finish.mockImplementation(async (how) => (how === "save" ? "saved" : "discarded"));
  vi.resetModules();
  controller = await import("./record-controller");
  controller.setOpenEntry(openEntry);
});

describe("the record key and the recorder", () => {
  it("saves a hold and says so", async () => {
    controller.keyDown();
    await settle();
    expect(recorder.begin).toHaveBeenCalledTimes(1);
    expect(controller.getRecordSnapshot().liveSince).toBeDefined();
    vi.advanceTimersByTime(2500);
    controller.keyUp(true);
    await settle();
    expect(recorder.finish).toHaveBeenCalledWith("save");
    expect(controller.getRecordSnapshot()).toMatchObject({
      hint: "saved",
      liveSince: undefined,
      liveEntry: undefined,
    });
    expect(controller.getRecordSnapshot().state.phase).toBe("idle");
    expect(openEntry).not.toHaveBeenCalled();
  });

  it("throws a tap away, and the key works again at once, however many taps", async () => {
    for (let i = 0; i < 6; i += 1) {
      controller.keyDown();
      vi.advanceTimersByTime(120);
      controller.keyUp(true);
    }
    await settle();
    expect(recorder.begin).toHaveBeenCalledTimes(6);
    expect(recorder.finish.mock.calls.every(([how]) => how === "discard")).toBe(true);
    expect(controller.getRecordSnapshot().hint).toBe("tooShort");
    // And then a real recording.
    controller.keyDown();
    await settle();
    vi.advanceTimersByTime(1500);
    controller.keyUp(true);
    await settle();
    expect(recorder.finish).toHaveBeenLastCalledWith("save");
  });

  it("lets go of the microphone when the finger went up before it came on", async () => {
    let started: (value: string) => void = () => undefined;
    recorder.begin.mockImplementationOnce(
      () => new Promise<string>((resolve) => (started = resolve)),
    );
    controller.keyDown();
    await settle();
    vi.advanceTimersByTime(200);
    controller.keyUp(true);
    await settle();
    expect(recorder.finish).not.toHaveBeenCalled();
    started("started");
    await settle();
    expect(recorder.finish).toHaveBeenCalledWith("discard");
    expect(controller.getRecordSnapshot().liveSince).toBeUndefined();
  });

  it.each([
    ["saved", 0, 1500],
    ["tooShort", 0, 200],
    ["cancelled", -100, 1500],
  ])("says so when the microphone came on too late, right after %s", async (before, dx, ms) => {
    controller.keyDown();
    await settle();
    vi.advanceTimersByTime(ms);
    controller.keyMove(dx, 0);
    controller.keyUp(true);
    await settle();
    expect(controller.getRecordSnapshot().hint).toBe(before);
    let started: (value: string) => void = () => undefined;
    recorder.begin.mockImplementationOnce(
      () => new Promise<string>((resolve) => (started = resolve)),
    );
    recorder.finish.mockImplementation(async (how) => (how === "save" ? "none" : "discarded"));
    controller.keyDown();
    await settle();
    vi.advanceTimersByTime(1500);
    controller.keyUp(true);
    started("started");
    await settle();
    expect(controller.getRecordSnapshot().hint).toBe("failed");
  });

  it("keeps saying that a start failed when the next press was already down", async () => {
    // Nothing ever records here, so there is nothing to save.
    recorder.finish.mockImplementation(async (how) => (how === "save" ? "none" : "discarded"));
    let started: (value: string) => void = () => undefined;
    recorder.begin.mockImplementationOnce(
      () => new Promise<string>((resolve) => (started = resolve)),
    );
    controller.keyDown();
    await settle();
    vi.advanceTimersByTime(1500);
    controller.keyUp(true);
    controller.keyDown();
    started("failed");
    await settle();
    vi.advanceTimersByTime(1500);
    controller.keyUp(true);
    await settle();
    expect(controller.getRecordSnapshot().hint).toBe("failed");
  });

  it("says so when a locked recording captured nothing", async () => {
    controller.startLocked();
    await settle();
    recorder.finish.mockImplementationOnce(async () => "empty");
    vi.advanceTimersByTime(5000);
    controller.keyDown();
    await settle();
    expect(controller.getRecordSnapshot().hint).toBe("failed");
  });

  it("opens the entry after letting go on the pencil", async () => {
    controller.keyDown();
    await settle();
    vi.advanceTimersByTime(2000);
    controller.keyMove(100, 0);
    expect(controller.getRecordSnapshot().state.editArmed).toBe(true);
    controller.keyUp(true);
    await settle();
    expect(recorder.finish).toHaveBeenCalledWith("save");
    expect(openEntry).toHaveBeenCalledWith("entry-1");
  });

  it("locks on the lock, stays recording, and discards with one press on the trash", async () => {
    controller.keyDown();
    await settle();
    controller.keyMove(0, -80);
    controller.keyUp(true);
    await settle();
    expect(controller.getRecordSnapshot().state.phase).toBe("locked");
    expect(recorder.finish).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    controller.cancelRecording();
    await settle();
    expect(recorder.finish).toHaveBeenCalledWith("discard");
    expect(controller.getRecordSnapshot().state.phase).toBe("idle");
  });

  it("says why it could not start, and tries again on the next press", async () => {
    recorder.begin.mockImplementationOnce(async () => "permission");
    controller.keyDown();
    await settle();
    expect(controller.getRecordSnapshot()).toMatchObject({ hint: "permissionDenied" });
    expect(controller.getRecordSnapshot().state.phase).toBe("idle");
    controller.keyUp(true);
    await settle();
    controller.keyDown();
    await settle();
    expect(recorder.begin).toHaveBeenCalledTimes(2);
    expect(controller.getRecordSnapshot().liveSince).toBeDefined();
  });

  it("puts the key back when saving fails, so the next recording can start", async () => {
    recorder.finish.mockImplementationOnce(async () => {
      throw new Error("its diary is not open");
    });
    controller.keyDown();
    await settle();
    vi.advanceTimersByTime(2000);
    controller.keyUp(true);
    await settle();
    expect(controller.getRecordSnapshot()).toMatchObject({ hint: "failed" });
    controller.keyDown();
    await settle();
    expect(recorder.begin).toHaveBeenCalledTimes(2);
  });

  it("does not announce or open an entry when nothing was captured", async () => {
    recorder.finish.mockImplementationOnce(async () => "empty");
    controller.keyDown();
    await settle();
    vi.advanceTimersByTime(2000);
    controller.keyMove(100, 0);
    controller.keyUp(true);
    await settle();
    expect(openEntry).not.toHaveBeenCalled();
    expect(controller.getRecordSnapshot().hint).toBe("failed");
  });

  it("holds playback back for a press and lets it go on after a mere tap", async () => {
    player.playsOn.mockReturnValue(true);
    controller.keyDown();
    await settle();
    expect(player.pause).toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    controller.keyUp(true);
    await settle();
    expect(player.resume).toHaveBeenCalled();
    expect(player.stop).not.toHaveBeenCalled();
  });

  it("holds playback back before the microphone opens, and leaves it alone when nothing plays on", async () => {
    controller.keyDown();
    await settle();
    expect(player.pause).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    controller.keyUp(true);
    await settle();
    expect(player.resume).not.toHaveBeenCalled();
    vi.clearAllMocks();
    player.playsOn.mockReturnValue(true);
    controller.keyDown();
    await settle();
    expect(player.pause.mock.invocationCallOrder[0]).toBeLessThan(
      recorder.begin.mock.invocationCallOrder[0] ?? 0,
    );
  });
});
