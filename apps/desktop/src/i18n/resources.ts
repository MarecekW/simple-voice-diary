import phone from "../../../mobile/src/lib/i18n/locales/en.json";
import desktop from "./desktop.json";

type Catalog = { [key: string]: string | Catalog };

/** The phone's words, with the desktop's own wording laid over them key by key. */
export function overlay(base: Catalog, over: Catalog): Catalog {
  const out: Catalog = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const below = out[key];
    out[key] =
      typeof value === "object" && typeof below === "object" ? overlay(below, value) : value;
  }
  return out;
}

/**
 * The desktop's catalog: the phone's words, then what the desktop says, and off the Mac its
 * wording for a computer that is not a Mac ("this computer", Ctrl, Windows' settings).
 */
export function catalog(mac: boolean): Catalog {
  const { pc, ...shared } = desktop;
  const base = overlay(phone, shared);
  return mac ? base : overlay(base, pc);
}

// From the web view, not the core: the catalog is made before the core has answered.
const isMac = navigator.userAgent.includes("Macintosh");

export const resources = { en: { translation: catalog(isMac) } } as const;
