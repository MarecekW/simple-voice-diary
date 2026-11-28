import { tokens, type ColorToken } from "@repo/tokens";
import * as SecureStore from "~/lib/secure-store";
import { colorScheme } from "nativewind";
import { useColorScheme } from "react-native";

export type Palette = Record<ColorToken, string>;

/**
 * The palette as plain values, for what cannot take a class name: icons, Reanimated
 * styles, the widget, native props. Layout and ordinary colors use NativeWind classes.
 */
export function usePalette(): Palette {
  return useIsDark() ? tokens.color.dark : tokens.color.light;
}

/** Whether the app is drawn dark: the theme chosen in the app, or the device's when it follows it. */
export const useIsDark = (): boolean => useColorScheme() === "dark";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
const THEME_KEY = "pref-theme";
let applied: Theme | undefined;

/**
 * Light, dark, or whatever the phone is set to. The choice is one of the user's synced
 * settings; it is also kept on the phone, so the app opens in it before the diary is read
 * and stays in it on the sign-in screens.
 */
export function applyTheme(theme: Theme): void {
  if (theme === applied) return;
  applied = theme;
  colorScheme.set(theme);
  if (SecureStore.getItem(THEME_KEY) !== theme) SecureStore.setItem(THEME_KEY, theme);
}
/** At launch: the theme chosen last time on this phone. */
export function applySavedTheme(): void {
  const saved = SecureStore.getItem(THEME_KEY);
  if (saved === "light" || saved === "dark") applyTheme(saved);
}

export const RADIUS = tokens.radius;
export const HARD_WALL = tokens.size.hardWall;
export const HARD_WALL_PRESSED = tokens.size.hardWallPressed;
