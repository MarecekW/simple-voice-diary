/** The encoder's steady rate, in bits a second: the recorder is set to it. */
export const BIT_RATE = 64_000;
export const BYTES_PER_SECOND = BIT_RATE / 8;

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
export function recordingLimitSeconds(maxUploadMb?: number, maxRecordingSeconds?: number): number {
  const bySize = ((maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB) * 1024 * 1024 * 0.95) / BYTES_PER_SECOND;
  const byLength = Math.max(
    (maxRecordingSeconds ?? DEFAULT_MAX_RECORDING_SECONDS) - LENGTH_MARGIN_SECONDS,
    60,
  );
  return Math.floor(Math.min(bySize, byLength));
}
