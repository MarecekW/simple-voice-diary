import { useEffect } from "react";

import type { UserSettings } from "../generated/UserSettings";

/** Draws this window dark or light: as the account chose, or as the system is. */
export function useDarkClass(theme: UserSettings["theme"]): void {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () =>
      document.documentElement.classList.toggle(
        "dark",
        theme === "dark" || (theme === "system" && media.matches),
      );
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
}
