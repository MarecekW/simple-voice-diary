// Who is signed in on this device, and to which server. Kept in the keychain (iOS) or the
// Keystore (Android). At a cold start, or when the widget opens the app, it says which local
// database to open before any network call.
import * as SecureStore from "~/lib/secure-store";

export type Session = {
  serverUrl: string;
  /** Identifies the server; with `userId` it names the local database. */
  instanceId: string;
  token: string;
  userId: string;
  username: string;
  displayName: string;
  role: "admin" | "member";
  mustChangePassword: boolean;
  /** The server's upload limit, as told at sign-in. A recording stops itself just under it. */
  maxUploadMb?: number;
  /** The longest recording the server accepts, as told at sign-in. A recording stops before it. */
  maxRecordingSeconds?: number;
  /** The server's limits on what is typed, as told at sign-in and by `refreshMe`. */
  limits?: TextLimits;
};

export type TextLimits = {
  titleMaxLength: number;
  noteMaxLength: number;
  tagMaxLength: number;
  tagsPerEntry: number;
};
/**
 * Used only until the server has said its own: a stored session may have no limits, and gets
 * them at the next successful `refreshMe`. Deliberately the smallest a server is known to ask.
 */
const LIMITS_UNTIL_TOLD: TextLimits = {
  titleMaxLength: 80,
  noteMaxLength: 20000,
  tagMaxLength: 30,
  tagsPerEntry: 30,
};
export const textLimits = (session: Session | null): TextLimits =>
  session?.limits ?? LIMITS_UNTIL_TOLD;

const KEY = "session";
const LAST_SERVER = "last-server";
let cached: Session | null | undefined;
const listeners = new Set<() => void>();

/**
 * Set when the server signed this phone out (a password changed elsewhere, the device
 * removed, the account disabled), so the sign-in screen can say so. Cleared at sign-in.
 */
let signedOutByServer = false;
export const wasSignedOutByServer = (): boolean => signedOutByServer;
export function noteSignedOutByServer(on: boolean): void {
  signedOutByServer = on;
}

export function getSession(): Session | null {
  if (cached === undefined) {
    const raw = SecureStore.getItem(KEY);
    cached = raw === null ? null : (JSON.parse(raw) as Session);
  }
  return cached;
}

export function setSession(session: Session | null): void {
  cached = session;
  if (session === null) SecureStore.deleteItemAsync(KEY).catch(() => undefined);
  else {
    signedOutByServer = false;
    SecureStore.setItem(KEY, JSON.stringify(session));
    SecureStore.setItem(LAST_SERVER, session.serverUrl);
  }
  for (const listener of listeners) listener();
}

export function updateSession(patch: Partial<Session>): void {
  const current = getSession();
  if (current === null) return;
  // Nothing new: nobody is told, and nothing is written.
  const next = { ...current, ...patch };
  if (JSON.stringify(next) !== JSON.stringify(current)) setSession(next);
}

/** The address used last time, to pre-fill the sign-in screen after a sign-out. */
export function lastServerUrl(): string {
  return SecureStore.getItem(LAST_SERVER) ?? "";
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The local database of one user on one server. Another user never opens the same file. */
export const databaseKey = (s: Pick<Session, "instanceId" | "userId">): string =>
  `${s.instanceId}_${s.userId}`;
