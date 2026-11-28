import en from "./locales/en.json";

/** Every language the app ships. English only for now; add a locale file and a line here. */
export const resources = { en: { translation: en } } as const;

export const defaultLanguage = "en";
export type Language = keyof typeof resources;

/** Picks the first of the device's preferred languages that we ship, else English. */
export function pickLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    if (base !== undefined && base in resources) return base as Language;
  }
  return defaultLanguage;
}
