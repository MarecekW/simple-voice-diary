// What a client sync engine looks like from the outside. The TypeScript engine (sync-engine.ts) and
// the desktop app's Rust engine (diary-sync) both have this shape and are tested through it by the
// conformance vectors in spec/sync/vectors.
import type { SqlDriver } from "./sql";
import type { LocalAction, LocalState } from "./vector";
import type { ServerAudio, UserSettings } from "./store";

export type SyncRequest = {
  method: "GET" | "PUT" | "POST" | "DELETE" | "PATCH";
  /** Path without query, e.g. `/api/v1/entries/123`. */
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  /** JSON body. */
  body?: unknown;
  /** Set for an audio upload instead of `body`: the transport streams this entry's local file. */
  file?: { entryId: string };
};

export type SyncResponse = { status: number; body?: unknown };

/** Thrown by a transport when no response arrived. */
export class NetworkError extends Error {
  constructor(message = "network error") {
    super(message);
    this.name = "NetworkError";
  }
}

export interface SyncTransport {
  /**
   * Sends one request of `account`, the key the account's store was opened with. It goes out
   * with that account's credentials or not at all: when that account is no longer the one
   * signed in, the transport throws a NetworkError. Otherwise a sign-in as somebody else
   * while an operation runs would send the first account's changes with the second's token.
   * The desktop's transport takes no account: its core pins it to one session for each sync
   * cycle and refuses alike once that session is gone.
   */
  send(request: SyncRequest, account: string): Promise<SyncResponse>;
}

export type SyncEngineDeps = {
  transport: SyncTransport;
  /** Opens (creating if needed) the local database for one user. Different users never share one. */
  openStore: (userKey: string) => SqlDriver;
  /** Source of ids for new outbox items. Must give lower-case UUIDs. */
  nextMutationId: () => string;
  /** Current time as an ISO-8601 UTC string with milliseconds. */
  now: () => string;
  /**
   * Called after the engine removed an entry for good (a purge) and that change is committed,
   * so its local audio can go.
   */
  onEntryPurged?: (entryId: string) => void;
  /** Called after any change to local data, so the UI can re-read. */
  onChange?: () => void;
};

/**
 * Why the last request did not succeed: the HTTP status (0: no answer) and the server's
 * error code ("network" when there was no answer; "not-from-the-server" when the answer
 * carried no code of ours, e.g. a proxy's error page).
 */
export type SyncProblem = { at: string; status: number; code: string };

/**
 * Rules every engine follows:
 * - Local actions (`apply`) wait only for other database writes, never for the network.
 * - Network operations do not overlap each other: a second call waits for the first.
 * - `apply` never touches the network. Triggers that start a sync live outside the engine.
 * - `push`, `pull`, `uploadAudio` and `sync` RESOLVE when a request fails or is refused:
 *   the outcome is visible in the state. They reject only for a bug.
 * - Local state belongs to one user. Signing in as another user switches to that user's
 *   state; nothing of the previous user is shown or sent.
 */
export interface SyncEngine {
  /** Replaces all local state. Used by tests and by first launch. */
  load(state: LocalState): Promise<void>;
  /** A local change: updates local data and the outbox in one transaction. */
  apply(action: LocalAction): Promise<void>;
  /** Sends outbox items in order. Stops at the first request that fails. */
  push(): Promise<void>;
  /** Fetches and applies change pages until there are no more. */
  pull(): Promise<void>;
  /** Uploads pending audio for entries the server has confirmed (version > 0). */
  uploadAudio(): Promise<void>;
  /** push, then pull, then uploadAudio. A failed request ends the cycle. */
  sync(): Promise<void>;
  /** The last answer from the server that was not a success, or a request that got none. */
  lastProblem(): SyncProblem | undefined;
  snapshot(): Promise<LocalState>;
  /** The server's length and loudness for each entry whose audio it has processed. */
  serverAudio(): Promise<Record<string, ServerAudio>>;
  /** The user's settings as last pulled; undefined before the first pull. */
  settings(): Promise<UserSettings | undefined>;
}

export type SyncEngineFactory = (deps: SyncEngineDeps) => SyncEngine;

export type { ServerAudio, UserSettings } from "./store";
export { DEFAULT_SETTINGS } from "./store";
