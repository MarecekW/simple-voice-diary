// Which quality a recording is made in when the switch and the record key follow each other
// closely. The native recorder and the phone are stand-ins.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as QualityModule from "./record-quality";
import type * as RecorderModule from "./recorder";

type Options = { bitRate: number; android: { maxFileSize: number; audioSource?: string } };

const phone = { OS: "android" };
/** Every native recorder made, in order. */
let made: FakeRecorder[] = [];
/** Set to hold a preparation until it is called. */
let held: Promise<void> | undefined;
/** How many of the next preparations fail. */
let failing = 0;
const app = { currentState: "active" };

class FakeRecorder {
  prepared: Options | undefined;
  recordedFor: number | undefined;
  released = false;
  constructor() {
    made.push(this);
  }
  /** Tells the app what the native recorder reports. */
  report: (status: { isFinished: boolean; hasError: boolean }) => void = () => undefined;
  addListener(_: string, listener: typeof this.report): void {
    this.report = listener;
  }
  async prepareToRecordAsync(options: Options): Promise<void> {
    await held;
    if (failing > 0) {
      failing -= 1;
      throw new Error("not ready");
    }
    if (this.released) throw new Error("released while it was being prepared");
    this.prepared = options;
  }
  record({ forDuration }: { forDuration: number }): void {
    this.recordedFor = forDuration;
  }
  stop = vi.fn(async () => undefined);
  release(): void {
    this.released = true;
  }
  getStatus() {
    return { durationMillis: 0, isRecording: true };
  }
}

vi.mock("react-native", () => ({
  AppState: app,
  Platform: phone,
}));
vi.mock("expo-audio", () => ({
  AudioModule: {
    AudioRecorder: FakeRecorder,
    getRecordingPermissionsAsync: async () => ({ granted: true }),
  },
  RecordingPresets: { HIGH_QUALITY: { ios: {} } },
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setIsAudioActiveAsync: async () => undefined,
}));
vi.mock("expo-file-system", () => ({ File: vi.fn(), Paths: { availableDiskSpace: 1e9 } }));
const stored = new Map<string, string>();
vi.mock("~/lib/secure-store", () => ({
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  deleteItemAsync: async (key: string) => void stored.delete(key),
}));
let ids = 0;
const act = vi.fn(async (_: { action: string; durationMs?: number }) => undefined);
vi.mock("~/lib/engine", () => ({
  act: (action: { action: string; durationMs?: number }) => act(action),
  ensureOpen: async () => true,
  signOutIfWaiting: async () => undefined,
  syncNow: vi.fn(),
  newId: () => `id-${String((ids += 1))}`,
  watchRecording: vi.fn(),
}));
vi.mock("~/lib/engine/audio-files", () => ({
  captureFile: () => ({ exists: true, size: 1000, delete: () => undefined }),
  sha256OfFile: async () => "hash",
  setDiaryAudioMode: async () => undefined,
}));
/** What the phone does when a call is picked up; undefined while nobody watches for it. */
let pickUp: (() => void) | undefined;
vi.mock("../../modules/phone-calls", () => ({
  watchCalls: (answered: () => void) => {
    pickUp = answered;
    return () => {
      pickUp = undefined;
    };
  },
}));
const LIMITS = { maxUploadMb: 200, maxRecordingSeconds: 28_800 };
let limits = LIMITS;
vi.mock("~/lib/session", () => ({
  databaseKey: () => "me",
  getSession: () => limits,
}));

let recorder: typeof RecorderModule;
let quality: typeof QualityModule;

beforeEach(async () => {
  vi.useFakeTimers();
  made = [];
  held = undefined;
  stored.clear();
  act.mockClear();
  pickUp = undefined;
  limits = LIMITS;
  failing = 0;
  app.currentState = "active";
  phone.OS = "android";
  vi.resetModules();
  quality = await import("./record-quality");
  recorder = await import("./recorder");
});

/** The recorder that records, and that it is the only one not let go of. */
function recording(): FakeRecorder {
  const left = made.filter((r) => !r.released);
  expect(left).toHaveLength(1);
  const [one] = left;
  if (one?.recordedFor === undefined) throw new Error("nothing records");
  return one;
}

const VOICE = { bitRate: 64_000, limit: 24_903 };
const HIFI = { bitRate: 192_000, limit: 8_301 };

describe("the quality of a recording", () => {
  it.each([
    ["voice", "hifi", HIFI],
    ["hifi", "voice", VOICE],
  ] as const)("follows a switch from %s to %s right before the key", async (from, to, want) => {
    quality.setRecordQuality(from);
    await recorder.prepare();
    quality.setRecordQuality(to);
    expect(await recorder.begin()).toBe("started");
    const used = recording();
    expect(used.prepared?.bitRate).toBe(want.bitRate);
    expect(used.recordedFor).toBe(want.limit);
    expect(used.prepared?.android.maxFileSize).toBe((want.limit * want.bitRate) / 8);
  });

  it("follows a switch while a recorder is being prepared", async () => {
    let go = (): void => undefined;
    held = new Promise((resolve) => (go = resolve));
    const preparing = recorder.prepare();
    await vi.advanceTimersByTimeAsync(0);
    quality.setRecordQuality("hifi");
    const begun = recorder.begin();
    await vi.advanceTimersByTimeAsync(0);
    go();
    await preparing;
    expect(await begun).toBe("started");
    expect(recording().prepared?.bitRate).toBe(HIFI.bitRate);
  });

  it("makes no new recorder when the switch went there and back", async () => {
    await recorder.prepare();
    quality.setRecordQuality("hifi");
    quality.setRecordQuality("voice");
    expect(await recorder.begin()).toBe("started");
    expect(recording().prepared?.bitRate).toBe(VOICE.bitRate);
    expect(made).toHaveLength(1);
  });

  it("stays as it began when the switch is pressed during it", async () => {
    await recorder.begin();
    quality.setRecordQuality("hifi");
    await vi.advanceTimersByTimeAsync(100);
    expect(recording().prepared?.bitRate).toBe(VOICE.bitRate);
  });

  it("records both from the ordinary microphone, so that they are equally loud", async () => {
    await recorder.prepare();
    expect(made[0]?.prepared?.android.audioSource).toBe("mic");
    quality.setRecordQuality("hifi");
    await recorder.begin();
    expect(recording().prepared?.android.audioSource).toBe("mic");
  });

  it("is followed on iOS too, with its limit", async () => {
    phone.OS = "ios";
    await recorder.prepare();
    quality.setRecordQuality("hifi");
    expect(await recorder.begin()).toBe("started");
    expect(recording().prepared?.bitRate).toBe(HIFI.bitRate);
    expect(recording().recordedFor).toBe(HIFI.limit);
  });

  it("is followed when the recorder made after the switch fails at first", async () => {
    await recorder.prepare();
    quality.setRecordQuality("hifi");
    failing = 1;
    expect(await recorder.begin()).toBe("started");
    expect(recording().prepared?.bitRate).toBe(HIFI.bitRate);
  });

  it("leaves no recorder prepared when the app is left during the switch", async () => {
    await recorder.prepare();
    quality.setRecordQuality("hifi");
    app.currentState = "background";
    await recorder.release();
    expect(made.filter((r) => !r.released)).toEqual([]);
  });

  it("leaves none when signed out right after the switch", async () => {
    await recorder.prepare();
    quality.setRecordQuality("hifi");
    await recorder.release();
    expect(made.filter((r) => !r.released)).toEqual([]);
  });

  it("is kept for the next launch", async () => {
    quality.setRecordQuality("hifi");
    vi.resetModules();
    const again = await import("./record-quality");
    expect(again.recordQuality()).toBe("hifi");
  });
});

describe("the length of a recording", () => {
  const saved = () => act.mock.calls.find(([a]) => a.action === "audioRecorded")?.[0].durationMs;
  const itself = () => recording().report({ isFinished: true, hasError: false });
  const theUser = () => void recorder.finish("save");

  it.each([
    ["is what the clock says", 60_000, 60_000],
    ["is never negative, when the clock was set back", -3_600_000, 0],
    ["is never over the limit, when the phone slept before it heard", 80_000_000, 24_903_000],
  ])("%s", async (_, passed, want) => {
    for (const end of [itself, theUser]) {
      act.mockClear();
      vi.setSystemTime(100_000_000);
      await recorder.begin();
      vi.setSystemTime(100_000_000 + passed);
      end();
      await vi.advanceTimersByTimeAsync(0);
      expect(saved()).toBe(want);
    }
  });

  it("keeps to the limit it began with, when the server's limit changes meanwhile", async () => {
    vi.setSystemTime(100_000_000);
    await recorder.begin();
    limits = { ...LIMITS, maxRecordingSeconds: 600 };
    vi.setSystemTime(100_000_000 + 1_200_000);
    await recorder.finish("save");
    expect(saved()).toBe(1_200_000);
  });

  it("answers a stop that comes while one that ended by itself is still being saved", async () => {
    await recorder.begin();
    itself();
    expect(await recorder.finish("save")).toBe("saved");
    expect(act.mock.calls.filter(([a]) => a.action === "audioRecorded")).toHaveLength(1);
    expect(await recorder.finish("save")).toBe("none");
  });
});

describe("a call during a recording", () => {
  it("ends and saves it when it is picked up, and says so", async () => {
    const ended = vi.fn();
    recorder.onRecordingEnded(ended);
    vi.setSystemTime(100_000_000);
    await recorder.begin();
    vi.setSystemTime(100_005_000);
    pickUp?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toHaveBeenCalledExactlyOnceWith(true);
    expect(act).toHaveBeenCalledWith(
      expect.objectContaining({ action: "audioRecorded", durationMs: 5000 }),
    );
  });

  it("is watched for only while a recording runs", async () => {
    await recorder.prepare();
    expect(pickUp).toBeUndefined();
    for (const how of ["save", "discard"] as const) {
      await recorder.begin();
      expect(pickUp).toBeDefined();
      await recorder.finish(how);
      expect(pickUp).toBeUndefined();
    }
  });
});
