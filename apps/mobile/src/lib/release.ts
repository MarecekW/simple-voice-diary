// The server and the apps share one version. What this app needs
// of the server, and where new versions are published.
import { compareVersions } from "@repo/core";

/**
 * The oldest server this app works with. Raised by
 * `npm run version:bump -- <kind> --needs-server` when the app relies on something new there.
 */
export const MIN_SERVER_VERSION = "0.1.7";

/** The project's home: the source code, the issues and the releases. */
export const REPO_URL = "https://github.com/MarecekW/simple-voice-diary";
/** Where new versions of the apps are published. */
export const RELEASES_URL = `${REPO_URL}/releases/latest`;
/** What one version brought: its release notes. */
export const releaseNotesUrl = (version: string): string => `${REPO_URL}/releases/tag/v${version}`;
/** This app, as published with one version. */
export const appDownloadUrl = (version: string): string =>
  `${REPO_URL}/releases/download/v${version}/SimpleVoiceDiary.apk`;

export type VersionStanding =
  /** Nothing to say. */
  | { kind: "current" }
  /** The server is older than this app needs: nothing syncs until it is updated. */
  | { kind: "serverTooOld" }
  /** The server runs a newer version, so a newer app exists. */
  | { kind: "updateAvailable"; version: string };

/** What the server's version means for this app. */
export function versionStanding(server: string, app: string): VersionStanding {
  if (server === "") return { kind: "current" };
  if (compareVersions(server, MIN_SERVER_VERSION) < 0) return { kind: "serverTooOld" };
  if (compareVersions(server, app) > 0) return { kind: "updateAvailable", version: server };
  return { kind: "current" };
}

/**
 * What there is to do about this app's own version: a newer one is published, or this one
 * is too old for the server (`outdated`, its 426) and must be updated before anything syncs.
 */
export type AppUpdate =
  | { kind: "available"; version: string }
  /** `version`: the server's, which this app must reach; empty while it has not said. */
  | { kind: "needed"; version: string };

/** Whether this app should be updated; said in Settings, on the sync page and by a dot. */
export function appUpdate(server: string, app: string, outdated: boolean): AppUpdate | undefined {
  if (outdated) return { kind: "needed", version: server };
  const standing = versionStanding(server, app);
  return standing.kind === "updateAvailable"
    ? { kind: "available", version: standing.version }
    : undefined;
}
