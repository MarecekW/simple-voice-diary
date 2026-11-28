// React Native's fetch has no time limits of its own: a request into a connection that has
// gone quiet (a VPN tunnel that dropped) never ends. Every fetch waits through
// `withTimeLimit`, so it always ends, one way or the other, and the request is cancelled,
// not only abandoned. Audio going up or coming down is a native transfer with no total
// limit; the platform's read timeout ends one that goes quiet. A native call that may
// never answer waits through `withTimeout`.

export class TimedOut extends Error {
  constructor() {
    super("timed out");
  }
}

const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

/** The promise's result, or a `TimedOut` rejection once `ms` have passed. */
export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimedOut()), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(asError(error));
      },
    );
  });
}

/**
 * The work's result, or a `TimedOut` rejection once `ms` have passed; then the signal the
 * work was given is aborted, so its request lets the connection go.
 */
export function withTimeLimit<T>(
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const abort = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      abort.abort();
      reject(new TimedOut());
    }, ms);
    work(abort.signal).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(asError(error));
      },
    );
  });
}

/** An ordinary request and its answer. */
export const REQUEST_MS = 30_000;
