// How long to wait before trying the server again by itself, after it could not be reached
// (the phone is offline, or the server is: a VPN that is off, a machine that is down).
// Pure, so it can be tested. A sync the user asks for never waits.

/** The waits, in order: quick at first, in case it was a blip, then patient. */
const RETRY_WAITS_MS = [15_000, 30_000, 60_000, 120_000, 300_000] as const;
/**
 * After this many tries in a row, nothing has changed that a try would notice: the app
 * waits half an hour between tries. Any change (another network, the VPN coming up, the
 * app brought to the front, Sync now) tries at once, whatever the wait.
 */
export const PATIENT_AFTER = 12;
const PATIENT_WAIT_MS = 30 * 60_000;

/** The wait after this many failed tries in a row (1 = the first failure). */
export function retryWaitMs(failures: number): number {
  if (failures <= 0) return 0;
  if (failures > PATIENT_AFTER) return PATIENT_WAIT_MS;
  return RETRY_WAITS_MS[Math.min(failures, RETRY_WAITS_MS.length) - 1] ?? 0;
}
