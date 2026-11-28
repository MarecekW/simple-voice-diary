import { describe, expect, it, vi } from "vitest";

import { TimedOut, withTimeLimit, withTimeout } from "./timeout";

describe("withTimeout", () => {
  it("gives the result of work that ends in time, and its own error when it fails", async () => {
    await expect(withTimeout(Promise.resolve(7), 1000)).resolves.toBe(7);
    await expect(withTimeout(Promise.reject(new Error("no")), 1000)).rejects.toThrow("no");
  });

  it("ends work that never ends", async () => {
    vi.useFakeTimers();
    const waiting = withTimeout(new Promise(() => undefined), 5000);
    const outcome = expect(waiting).rejects.toBeInstanceOf(TimedOut);
    await vi.advanceTimersByTimeAsync(5000);
    await outcome;
    vi.useRealTimers();
  });
});

describe("withTimeLimit", () => {
  it("gives the work's result and leaves its signal alone", async () => {
    let given: AbortSignal | undefined;
    await expect(
      withTimeLimit(1000, (signal) => {
        given = signal;
        return Promise.resolve(7);
      }),
    ).resolves.toBe(7);
    expect(given?.aborted).toBe(false);
  });

  it("aborts the work's signal and rejects when the time is up", async () => {
    vi.useFakeTimers();
    let given: AbortSignal | undefined;
    const waiting = withTimeLimit(5000, (signal) => {
      given = signal;
      return new Promise(() => undefined);
    });
    const outcome = expect(waiting).rejects.toBeInstanceOf(TimedOut);
    await vi.advanceTimersByTimeAsync(5000);
    await outcome;
    expect(given?.aborted).toBe(true);
    vi.useRealTimers();
  });
});
