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

/** The longest recording a server takes: it refuses one said to be much longer. */
const LONGEST_MS = 8 * 60 * 60 * 1000;

/**
 * How long a recording is, from its start to its file's last write. Only an estimate; the
 * server measures the real length. The size says less, since the bit rate depends on the
 * quality, the encoder and the sound: it is asked, as 64 kbps (eight bytes a millisecond),
 * only when the times make no sense (a clock that was changed).
 */
function estimateMs(file: CaptureFileInfo, startedAt: string): number {
  const ms = (file.modifiedAt ?? Number.NaN) - Date.parse(startedAt);
  if (ms > 0 && ms <= LONGEST_MS) return Math.round(ms);
  return Math.min(Math.round(file.size / 8), LONGEST_MS);
}

export function planRecovery(input: {
  files: readonly CaptureFileInfo[];
  markers: readonly CaptureMarker[];
  /** The account that is signed in. */
  owner: string;
  /** When each of this account's entries was recorded, by its id. */
  entries: ReadonlyMap<string, string>;
  /** Ids of this account's entries that have an audio record. */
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
    const recordedAt = input.entries.get(file.entryId);
    if (recordedAt !== undefined) {
      if (!input.audioIds.has(file.entryId))
        steps.push({
          kind: "finishAudio",
          entryId: file.entryId,
          estimatedMs: estimateMs(file, recordedAt),
        });
      if (marker !== undefined) steps.push({ kind: "forgetMarker", entryId: file.entryId });
      continue;
    }
    // No entry in this account. It is taken in only when its marker says it is this
    // account's. A file with no marker, or another account's, is left exactly as it is:
    // it is most likely a recording another account on this phone has not uploaded yet.
    if (marker !== undefined && marker.owner === input.owner)
      steps.push({ kind: "adopt", marker, estimatedMs: estimateMs(file, marker.startedAt) });
  }

  // A marker of this account whose file is gone has nothing left to recover.
  for (const marker of input.markers) {
    if (marker.owner !== input.owner || input.busy.has(marker.entryId)) continue;
    if (!present.has(marker.entryId)) steps.push({ kind: "forgetMarker", entryId: marker.entryId });
  }
  return steps;
}
