// How the app lives on this computer: the Dock, the menu bar, opening at login, and the
// system's own settings and pages it leads to.
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

import type { LoginItem } from "../generated/LoginItem";
import type { Microphone } from "../generated/Microphone";

export const system = {
  showInDock: (on: boolean) => invoke<undefined>("show_in_dock", { on }),
  showInMenuBar: (on: boolean) => invoke<undefined>("show_in_menu_bar", { on }),
  loginItem: () => invoke<LoginItem>("login_item"),
  openAtLogin: (on: boolean) => invoke<boolean>("open_at_login", { on }),
  defaultMicrophone: () => invoke<Microphone | null>("default_microphone"),
  globalHotkeyAvailable: () => invoke<boolean>("global_hotkey_available"),
};

/** The system's page where the microphone is allowed, if it has one. */
export function microphoneSettings(platform: string): string | null {
  if (platform === "macos")
    return "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
  if (platform === "windows") return "ms-settings:privacy-microphone";
  return null;
}

export function open(url: string): void {
  void openUrl(url);
}
