import "~/global.css";
import "~/lib/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { NavigationBar } from "expo-navigation-bar";
import * as Network from "expo-network";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { ToastHost } from "~/components/ui/toast";
import { tendCache } from "~/lib/cache";
// Follows the recorder from the start, whichever screen is open.
import "~/lib/keep-awake";
import { useSession } from "~/lib/diary";
import { syncNow, syncAtOnce } from "~/lib/engine";
import { recover } from "~/lib/recorder";
import { clearSharedCopies } from "~/lib/share";
import { applySavedTheme, useIsDark } from "~/lib/theme";

import { excludeFromBackup } from "../../modules/backup-exclusion";

// Before anything is drawn.
applySavedTheme();
// What was shared last time has long been read by the app it went to.
clearSharedCopies();
try {
  excludeFromBackup();
} catch {
  // Tried again at the next launch.
}

// A page's load that fails says nothing of its own: the sync status already says that the
// server cannot be reached, and the page keeps what it last had.
const queryClient = new QueryClient();

/**
 * Sync when the app starts, when it returns to the foreground, when the network comes back,
 * and every minute while open. While the server cannot be reached the minute timer is still
 * there, but `syncNow` lets most of its ticks pass.
 */
function useSyncTriggers(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    // Recovery first, silently; then sync, and after each sync the audio kept on the phone.
    const sync = (): void => void syncNow().then(tendCache);
    void recover()
      // What recovery could not finish stays on the phone for the next launch.
      .catch(() => undefined)
      .finally(sync);
    const timer = setInterval(sync, 60_000);
    // Coming back to the app, or the network coming back, is a reason to try at once,
    // however long the app had decided to wait for a server it could not reach.
    const now = (): void => void syncAtOnce().then(tendCache);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") now();
    });
    // A real change of the way out is a reason to try at once: another network, Wi-Fi
    // coming back in range, a VPN (Tailscale) coming up or going down, the internet coming
    // back. Android reports every flicker of a connection's properties, so a change has to
    // hold for a moment before it counts.
    let was: string | undefined;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const network = Network.addNetworkStateListener((state) => {
      const is =
        state.isConnected === true
          ? `${String(state.type)}/${state.isInternetReachable === false ? "closed" : "open"}`
          : "none";
      const came = was !== undefined && is !== "none" && is !== was;
      was = is;
      if (settle !== undefined) clearTimeout(settle);
      if (came) settle = setTimeout(now, 1500);
    });
    return () => {
      if (settle !== undefined) clearTimeout(settle);
      clearInterval(timer);
      sub.remove();
      network.remove();
    };
  }, [active]);
}

export default function RootLayout() {
  const session = useSession();
  const signedIn = session !== null && !session.mustChangePassword;
  useSyncTriggers(signedIn);
  const dark = useIsDark();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="auto" />
        {/* Android's own bar at the bottom follows the theme chosen in the app, not the phone's. */}
        <NavigationBar style="auto" />
        {/* On iOS each screen sets the status bar itself, and its "auto" follows the device,
            not the theme chosen in the app: so it is told the theme. */}
        <Stack
          screenOptions={{
            headerShown: false,
            animation: "none",
            ...(Platform.OS === "ios" && {
              statusBarStyle: dark ? "light" : "dark",
            }),
          }}
        >
          {/* Which screens exist depends on the session, so a signed-out user cannot reach the diary. */}
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="index" />
            <Stack.Screen name="record" />
            <Stack.Screen name="settings" />
            <Stack.Screen name="sync" />
            <Stack.Screen name="devices" />
            <Stack.Screen name="password" />
            <Stack.Screen name="admin" />
            <Stack.Screen name="entry/[id]" />
            <Stack.Screen name="trash" />
          </Stack.Protected>
          <Stack.Protected guard={session !== null && !signedIn}>
            <Stack.Screen name="temporary-password" />
          </Stack.Protected>
          <Stack.Protected guard={session === null}>
            <Stack.Screen name="sign-in" />
          </Stack.Protected>
        </Stack>
        <ToastHost />
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
