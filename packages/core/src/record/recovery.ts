// What to do, at launch, with the capture files an interruption left behind.
// Pure, so it can be tested without a phone. The rule it rests on: audio is never deleted,
// and a recording goes to the account that made it and to no other.

/** Written before a recording starts and removed once its entry exists. */
export type CaptureMarker = {
  entryId: string;
  startedAt: string;
  timeZone: string;
  /** The account (local database) the recording belongs to. */
  owner: string;
};

export type CaptureFileInfo = {
  entryId: string;
  size: number;
  /** When the file was last written, ms since the epoch, if the file system says. */
  modifiedAt?: number | undefined;
};

export type RecoveryStep =
  /** An empty file a prepared recorder left: nothing was captured. */
  | { kind: "removeEmpty"; entryId: string }
  /** A recording with no entry yet: make the entry and its audio record. */
  | { kind: "adopt"; marker: CaptureMarker; estimatedMs: number }
  /** An entry whose audio record was not written before the interruption. */
  | { kind: "finishAudio"; entryId: string; estimatedMs: number }
  /** A marker with nothing left to do for it. */
  | { kind: "forgetMarker"; entryId: string };

/** 64 kbps is eight bytes a millisecond. Only an estimate; the server measures the real length. */
const estimateMs = (size: number): number => Math.round(size / 8);

export function planRecovery(input: {
  files: readonly CaptureFileInfo[];
  markers: readonly CaptureMarker[];
  /** The account that is signed in. */
  owner: string;
  /** Ids of this account's entries, and of those that have an audio record. */
  entryIds: ReadonlySet<string>;
  audioIds: ReadonlySet<string>;
  /** Files in use right now: a recorder being prepared, prepared, or recording. */
  busy: ReadonlySet<string>;
}): RecoveryStep[] {
  const steps: RecoveryStep[] = [];
  const markerOf = new Map(input.markers.map((m) => [m.entryId, m]));
  const present = new Set(input.files.map((f) => f.entryId));

  for (const file of input.files) {
    if (input.busy.has(file.entryId)) continue;
    const marker = markerOf.get(file.entryId);
    if (file.size === 0) {
      steps.push({ kind: "removeEmpty", entryId: file.entryId });
      if (marker !== undefined) steps.push({ kind: "forgetMarker", entryId: file.entryId });
      continue;
    }
    if (input.entryIds.has(file.entryId)) {
      if (!input.audioIds.has(file.entryId))
        steps.push({
          kind: "finishAudio",
          entryId: file.entryId,
          estimatedMs: estimateMs(file.size),
        });
      if (marker !== undefined) steps.push({ kind: "forgetMarker", entryId: file.entryId });
      continue;
    }
    // No entry in this account. It is taken in only when its marker says it is this
    // account's. A file with no marker, or another account's, is left exactly as it is:
    // it is most likely a recording another account on this phone has not uploaded yet.
    if (marker !== undefined && marker.owner === input.owner)
      steps.push({ kind: "adopt", marker, estimatedMs: estimateMs(file.size) });
  }

  // A marker of this account whose file is gone has nothing left to recover.
  for (const marker of input.markers) {
    if (marker.owner !== input.owner || input.busy.has(marker.entryId)) continue;
    if (!present.has(marker.entryId)) steps.push({ kind: "forgetMarker", entryId: marker.entryId });
  }
  return steps;
}
