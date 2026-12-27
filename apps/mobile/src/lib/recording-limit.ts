import type { RecordQuality } from "~/lib/record-quality";

/**
 * The bit rate the recorder is asked for. Android lowers it, and says nothing, to what the
 * phone's own profile allows.
 */
export const BIT_RATE: Record<RecordQuality, number> = { voice: 64_000, hifi: 192_000 };
export const bytesPerSecond = (quality: RecordQuality): number => BIT_RATE[quality] / 8;

/** The server's default limits, used until this device has been told the real ones. */
const DEFAULT_MAX_UPLOAD_MB = 200;
const DEFAULT_MAX_RECORDING_SECONDS = 8 * 60 * 60;
/** How long before the server's length limit a recording stops. */
const LENGTH_MARGIN_SECONDS = 5 * 60;

/**
 * The longest a recording may run, in whole seconds: a little under what the server
 * accepts, 95 % of the upload limit or five minutes before the longest recording allowed,
 * whichever comes first, and never under a minute.
 */
export function recordingLimitSeconds(
  quality: RecordQuality,
  maxUploadMb?: number,
  maxRecordingSeconds?: number,
): number {
  const bySize =
    ((maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB) * 1024 * 1024 * 0.95) / bytesPerSecond(quality);
  const byLength = Math.max(
    (maxRecordingSeconds ?? DEFAULT_MAX_RECORDING_SECONDS) - LENGTH_MARGIN_SECONDS,
    60,
  );
  return Math.floor(Math.min(bySize, byLength));
}
