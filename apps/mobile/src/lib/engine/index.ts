// The app's one sync engine. A module-level singleton that starts without React, so the
// recorder and the widget's path into the app can use it before any screen is drawn.
import {
  createSyncEngine,
  type LocalAction,
  type LocalState,
  type SqlDriver,
  type SyncEngine,
  DEFAULT_SETTINGS,
  retryWaitMs,
  type ServerAudio,
  type UserSettings,
  type SyncProblem,
} from "@repo/core";
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import { v7 as uuidv7 } from "uuid";

import { apiFor, attempt, CLIENT_VERSION } from "~/lib/api";
import { openDriver } from "~/lib/engine/driver";
import { versionStanding } from "~/lib/release";
import { transport } from "~/lib/engine/transport";
import { withTimeLimit } from "~/lib/timeout";
import { cachedFile, captureFile } from "~/lib/engine/audio-files";
import {
  databaseKey,
  getSession,
  noteSignedOutByServer,
  setSession,
  updateSession,
} from "~/lib/session";

/** A lower-case UUIDv7. Hermes has no crypto.getRandomValues, so the bytes come from expo-crypto. */
export const newId = (): string => uuidv7({ random: Crypto.getRandomBytes(16) }).toLowerCase();

const drivers = new Map<string, SqlDriver>();
const listeners = new Set<() => void>();
let syncing = false;
let lastSyncFailed = false;

const engine: SyncEngine = createSyncEngine({
  transport,
  openStore: (key) => {
    let driver = drivers.get(key);
    if (driver === undefined) {
      driver = openDriver(`diary_${key}`);
      drivers.set(key, driver);
    }
    return driver;
  },
  nextMutationId: newId,
  now: () => new Date().toISOString(),
  onEntryPurged: (entryId) => {
    // Purged on the server: nothing of it stays on this phone, the cached copy included.
    for (const file of [captureFile(entryId), cachedFile(entryId)]) if (file.exists) file.delete();
  },
  onChange: () => notify(),
});

function notify(): void {
  for (const listener of listeners) listener();
}

/** Has the diary read again by whoever shows it (a setting was changed on this phone). */
export const touchDiary = (): void => notify();

/** Re-render when local data or the sync state changes. */
export function subscribeDiary(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let openedFor: string | undefined;
let opening: { key: string; done: Promise<void> } | undefined;

/** Opens the signed-in user's local database. Safe to call often, and from several places at once. */
export async function ensureOpen(): Promise<boolean> {
  const session = getSession();
  if (session === null) return false;
  const key = databaseKey(session);
  if (openedFor === key) return true;
  // One opening at a time: the diary screen and the first sync both ask at launch.
  if (opening?.key !== key) {
    const done = engine.apply({ action: "signIn", user: key }).then(() => {
      openedFor = key;
    });
    opening = { key, done };
    void done
      .catch(() => undefined)
      .finally(() => {
        if (opening?.done === done) opening = undefined;
      });
  }
  await opening.done;
  return openedFor === key;
}

export async function readState(): Promise<LocalState | undefined> {
  return (await ensureOpen()) ? engine.snapshot() : undefined;
}

/** The server's length and loudness of each entry's audio, for entries it has processed. */
export async function readServerAudio(): Promise<Record<string, ServerAudio>> {
  return (await ensureOpen()) ? engine.serverAudio() : {};
}

/** The user's settings as last pulled from the server, or the defaults before that. */
export async function readSettings(): Promise<UserSettings> {
  return ((await ensureOpen()) ? await engine.settings() : undefined) ?? DEFAULT_SETTINGS;
}

/** A local change. Never waits for the network. */
export async function act(action: LocalAction): Promise<void> {
  if (!(await ensureOpen())) return;
  await engine.apply(action);
}

/** One finished sync, for the sync page. Kept for this run of the app only. */
export type SyncRun = { at: number; tookMs: number; ok: boolean; reach: Reach };
const history: SyncRun[] = [];
const HISTORY_LIMIT = 30;
/** The last syncs, newest first. */
export const syncHistory = (): readonly SyncRun[] => history;

/**
 * Whether the server can be talked to: yes; no, because the phone has no network; or no,
 * although it has one (the server is down, or the VPN that leads to it is off).
 */
export type Reach = "ok" | "offline" | "unreachable";
let reach: Reach = "ok";
let outdated = false;
/** The server is older than this app needs: nothing is sent until it is updated. */
let serverTooOld = false;
/** Tries in a row that did not reach the server, and when the next one is due by itself. */
let failures = 0;
let retryAt = 0;
/** What the server last said about itself, and when. */
let server: { version: string; at: number; pingMs: number } | undefined;
/** How full the server's disk is, as it said at the last sync. */
export type ServerStorage = "ok" | "low" | "full";
let serverStorage: ServerStorage = "ok";
let problem: SyncProblem | undefined;

export type SyncStatus = {
  syncing: boolean;
  failed: boolean;
  /** The server no longer accepts this version of the app: nothing syncs until it is updated. */
  outdated: boolean;
  /** The server is older than this app works with: nothing syncs until whoever runs it updates it. */
  serverTooOld: boolean;
  reach: Reach;
  /** When the app will next try by itself, while the server cannot be reached; else 0. */
  retryAt: number;
  server: { version: string; at: number; pingMs: number } | undefined;
  /** Full: recordings wait on this device until the server has room. */
  serverStorage: ServerStorage;
  /**
   * Why the last sync did not get through, for the sync page: when, the HTTP status (0: no
   * answer) and the code. Cleared by a sync that gets through.
   */
  problem: SyncProblem | undefined;
};
export const syncStatus = (): SyncStatus => ({
  syncing,
  failed: lastSyncFailed,
  outdated,
  serverTooOld,
  reach,
  retryAt,
  server,
  serverStorage,
  problem,
});

/** A short question to the server, so that being unreachable is known in seconds, not minutes. */
const PING_TIMEOUT_MS = 4000;
async function probe(serverUrl: string): Promise<Reach> {
  try {
    const network = await Network.getNetworkStateAsync();
    if (network.isConnected === false) return "offline";
  } catch {
    // Not knowing is not being offline: ask the server.
  }
  const asked = Date.now();
  try {
    const body = await withTimeLimit(PING_TIMEOUT_MS, async (signal) => {
      const res = await fetch(`${serverUrl}/healthz`, {
        headers: { "X-Client-Version": CLIENT_VERSION },
        signal,
      });
      return res.ok ? ((await res.json()) as { version?: string }) : undefined;
    });
    if (body === undefined) return "unreachable";
    server = { version: body.version ?? "", at: Date.now(), pingMs: Date.now() - asked };
    return "ok";
  } catch {
    return "unreachable";
  }
}

/**
 * At every sync: how full the server is. Once per run of the app also what it says about
 * this account and its limits, so a limit changed on the server reaches a phone that signed
 * in long ago.
 */
let meAsked = false;
async function refreshMe(serverUrl: string): Promise<void> {
  const asking = getSession();
  const result = await attempt((signal) => apiFor(serverUrl).GET("/api/v1/auth/me", { signal }));
  // Signed out, or in as somebody else, while the answer was on its way: it is not theirs.
  const now = getSession();
  if (!result.ok || asking === null || now === null || now.token !== asking.token) return;
  serverStorage = result.data.server.storage;
  if (meAsked) return;
  meAsked = true;
  const { user, limits } = result.data;
  updateSession({
    displayName: user.displayName,
    role: user.role,
    maxUploadMb: limits.maxUploadMb,
    maxRecordingSeconds: limits.maxRecordingSeconds,
    limits: {
      titleMaxLength: limits.titleMaxLength,
      noteMaxLength: limits.noteMaxLength,
      tagMaxLength: limits.tagMaxLength,
      tagsPerEntry: limits.tagsPerEntry,
    },
  });
}

/**
 * One sync cycle. Concurrent calls collapse into the one already running.
 *
 * The server is asked whether it is there first. If it is not, nothing else is tried, and
 * the app waits longer each time before asking again by itself (`retryWaitMs`), so a phone
 * that is offline does not spend its day on requests that cannot succeed. A sync somebody
 * asked for (pulling a list down, the Sync key) is `syncAtOnce`.
 */
export const syncNow = (): Promise<void> => runSync(false);
/** The same, asked for by somebody (or by the network coming back): it does not wait. */
export const syncAtOnce = (): Promise<void> => runSync(true);

async function runSync(force: boolean): Promise<void> {
  const session = getSession();
  // Signed out by the server: nothing more is sent; the sign-out happens when the recording ends.
  if (syncing || session === null || signOutWaits) return;
  if (!force && Date.now() < retryAt) return;
  // Taken before the first wait, so two triggers at the same moment make one sync; and
  // given back whatever happens after it, or nothing would ever sync again.
  syncing = true;
  const startedAt = Date.now();
  // A sign-out, or a sign-in as somebody else, during the run cuts it short: what it saw
  // belongs to the account that left, so it is neither recorded nor acted on.
  const account = databaseKey(session);
  const stillOurs = (): boolean => {
    const now = getSession();
    return now !== null && databaseKey(now) === account;
  };
  let cutShort = false;
  try {
    if (!(await ensureOpen())) return;
    notify();
    reach = await probe(session.serverUrl);
    if (reach !== "ok") {
      unreachable(reach);
      return;
    }
    // A server older than this app needs could misread what it is sent: nothing is sent
    // until it is updated. Everything stays on the phone, and recording goes on.
    serverTooOld = versionStanding(server?.version ?? "", CLIENT_VERSION).kind === "serverTooOld";
    if (serverTooOld) return;
    await refreshMe(session.serverUrl).catch(() => undefined);
    await engine.sync();
    if (!stillOurs()) {
      cutShort = true;
      return;
    }
    const state = await engine.snapshot();
    // The cycle ends early on any failure; what is left unsent tells us whether it did.
    lastSyncFailed =
      state.auth === "signedIn" &&
      (state.outbox.some((i) => i.parked !== true) ||
        state.audio.some((a) => a.state === "pending" && versionOf(state, a.entryId) > 0));
    problem = lastSyncFailed ? engine.lastProblem() : undefined;
    // A connection that went away in the middle (Wi-Fi out of range, the VPN dropping) is
    // not an error of the sync: the server is asked again, and if it is gone, the app says
    // so and waits as it does for any absent server.
    if (lastSyncFailed && (problem?.status ?? 0) === 0) {
      reach = await probe(session.serverUrl);
      if (reach !== "ok") {
        unreachable(reach);
        return;
      }
    }
    failures = 0;
    retryAt = 0;
    outdated = state.auth === "outdated";
    if (state.auth === "signedOut") {
      // Revoked or disabled. The local data stays; only the token is gone. A recording in
      // progress is not cut short: its marker names its account, and the sign-out waits
      // until it has ended and been saved into that account's diary.
      if (recordingRuns()) signOutWaits = true;
      else await signOutForServer();
    } else if (state.auth === "passwordChangeRequired") updateSession({ mustChangePassword: true });
  } catch {
    lastSyncFailed = true;
  } finally {
    syncing = false;
    if (!cutShort) {
      // Refused for its version (either way round) is not a sync that went through.
      const ok = !lastSyncFailed && !outdated && !serverTooOld;
      history.unshift({ at: startedAt, tookMs: Date.now() - startedAt, ok, reach });
      if (history.length > HISTORY_LIMIT) history.length = HISTORY_LIMIT;
    }
    notify();
  }
}

/** The server could not be asked: wait, longer each time (`retryWaitMs`), and say why. */
function unreachable(why: Reach): void {
  failures += 1;
  retryAt = Date.now() + retryWaitMs(failures);
  lastSyncFailed = true;
  problem = {
    at: new Date().toISOString(),
    status: 0,
    code: why === "offline" ? "offline" : "unreachable",
  };
}

const versionOf = (state: LocalState, entryId: string): number =>
  state.entries.find((e) => e.id === entryId)?.version ?? 0;

/** Whether a recording runs, as the recorder says; it is told here so this module needs no recorder. */
let recordingRuns: () => boolean = () => false;
export function watchRecording(runs: () => boolean): void {
  recordingRuns = runs;
}
let signOutWaits = false;

/** The server signed this phone out: put away what must be, then give up the session. */
async function signOutForServer(): Promise<void> {
  signOutWaits = false;
  await beforeSignOut();
  openedFor = undefined;
  noteSignedOutByServer(true);
  setSession(null);
}

/** Called when a recording has ended: a sign-out that waited for it happens now. */
export async function signOutIfWaiting(): Promise<void> {
  if (signOutWaits) await signOutForServer();
}

const signOutTasks = new Set<() => Promise<void>>();
/** Registers work to finish while the diary is still open, before any sign-out. */
export function onBeforeSignOut(task: () => Promise<void>): () => void {
  signOutTasks.add(task);
  return () => signOutTasks.delete(task);
}
/** Runs before the session is given up, whoever gives it up. */
export async function beforeSignOut(): Promise<void> {
  await Promise.all([...signOutTasks].map((task) => task().catch(() => undefined)));
}

/** Forget which database is open (after sign-out), so the next sign-in opens its own. */
export function closeEngine(): void {
  openedFor = undefined;
  lastSyncFailed = false;
  reach = "ok";
  outdated = false;
  serverTooOld = false;
  failures = 0;
  retryAt = 0;
  server = undefined;
  serverStorage = "ok";
  problem = undefined;
  signOutWaits = false;
  meAsked = false;
  notify();
}
