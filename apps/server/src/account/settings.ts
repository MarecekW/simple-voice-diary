import { z } from "zod";

const isTimeZone = (tz: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** The canonical spelling of a zone; the input unchanged when it is not a zone at all. */
function canonicalTimeZone(tz: string): string {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return tz;
  }
}

/** An IANA zone, stored in its canonical spelling ("europe/prague" becomes "Europe/Prague"). */
export const TimeZone = z
  .string()
  .max(64)
  .refine(isTimeZone, "Unknown IANA time zone")
  .overwrite(canonicalTimeZone)
  // Only "Area/Location" names and UTC: aliases such as "EST5EDT" are not known to every client.
  .refine(
    (tz) => tz === "UTC" || /^[A-Za-z_]+\/[A-Za-z0-9_+\-/]+$/.test(tz),
    "Use an Area/Location time zone name",
  );

/** Per-user settings as clients see them. `backgroundVersion` is server-owned. */
export const SettingsSchema = z
  .object({
    timezone: TimeZone,
    playbackGapMs: z.int().min(0).max(5000),
    transitionSounds: z.boolean(),
    transitionSoundVolume: z.number().min(0).max(1),
    loudnessMatching: z.boolean(),
    theme: z.enum(["system", "light", "dark"]),
    backgroundVersion: z
      .int()
      .meta({ description: "Changes whenever the background image changes; 0 = none." }),
  })
  .meta({ id: "SettingsDto" });
export type Settings = z.infer<typeof SettingsSchema>;

const DEFAULT_SETTINGS: Settings = {
  timezone: "UTC",
  playbackGapMs: 1000,
  transitionSounds: true,
  transitionSoundVolume: 0.5,
  loudnessMatching: true,
  theme: "system",
  backgroundVersion: 0,
};

/** Reads stored settings, filling in defaults for keys added since they were written. */
export function parseSettings(json: string): Settings {
  let stored: unknown = {};
  try {
    stored = JSON.parse(json);
  } catch {
    // Unreadable settings fall back to defaults rather than locking the user out.
  }
  const merged = {
    ...DEFAULT_SETTINGS,
    ...(typeof stored === "object" && stored !== null ? stored : {}),
  };
  const parsed = SettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

/** What a client may change. Strict: `backgroundVersion` or an unknown key is rejected. */
export const SettingsPatchSchema = z
  .strictObject({
    displayName: z.string().trim().min(1).max(80),
    timezone: TimeZone,
    playbackGapMs: SettingsSchema.shape.playbackGapMs,
    transitionSounds: z.boolean(),
    transitionSoundVolume: SettingsSchema.shape.transitionSoundVolume,
    loudnessMatching: z.boolean(),
    theme: SettingsSchema.shape.theme,
  })
  .partial()
  .meta({ id: "SettingsPatchDto" });
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;
