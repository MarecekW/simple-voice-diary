// What the window shows. Signed in, it is four columns: the rail of places, the place in front, the
// inspector while an entry is being edited, and the console, which is there in every place. Nothing
// covers anything else except a row's menu and a dialog.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

import { CONSOLE_WIDTH, Console } from "./console/console";
import { INSPECTOR_WIDTH, Inspector } from "./inspector/inspector";
import { useAppState } from "./lib/app-state";
import { events } from "./lib/ipc";
import { listenToKeys } from "./lib/keys";
import { useLastOpen } from "./lib/last-open";
import { installMenus } from "./lib/menus";
import { followFailures } from "./lib/toast";
import { useSettings } from "./lib/settings";
import { useStore } from "./lib/store";
import { ui, uiActions } from "./lib/ui";
import { AdminPlace } from "./places/admin";
import { DevicesPlace } from "./places/devices";
import { DiaryPlace } from "./places/diary";
import { SettingsPlace } from "./places/settings";
import { SyncPlace } from "./places/sync";
import { TrashPlace } from "./places/trash";
import { relayPlayer } from "./player/relay";
import { Password, SignIn } from "./sign-in/sign-in";
import { ChromeOverlay } from "./ui/chrome";
import { RAIL_WIDTH, Rail } from "./ui/rail";
import { Toaster } from "./ui/toast";

const PLACES = {
  diary: DiaryPlace,
  trash: TrashPlace,
  sync: SyncPlace,
  devices: DevicesPlace,
  admin: AdminPlace,
  settings: SettingsPlace,
};

/** The theme the account chose, or the system's. */
function useTheme() {
  const theme = useSettings().theme;
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () =>
      document.documentElement.classList.toggle(
        "dark",
        theme === "dark" || (theme === "system" && media.matches),
      );
    apply();
    // The system's title bar (Windows, Linux) and window buttons follow the app's choice.
    void getCurrentWindow().setTheme(theme === "system" ? null : theme);
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
}

const SLIDE_MS = 160;

/**
 * The inspector's column: it slides in from the right edge as it opens and back out as it
 * closes, the place beside it widening and narrowing with it.
 */
function InspectorColumn({ inspected }: { inspected: string | null }) {
  // The entry still drawn while the column closes.
  const [shown, gone] = useLastOpen(inspected);
  const [isOpen, setOpen] = useState(false);
  if (inspected === null && isOpen) setOpen(false);
  useEffect(() => {
    if (inspected === null) {
      // Let go once the slide is over, or at once if it never opened.
      const timer = setTimeout(gone, SLIDE_MS);
      return () => {
        clearTimeout(timer);
      };
    }
    // Drawn closed once first, so that the opening is a change to slide through.
    const frame = requestAnimationFrame(() => {
      setOpen(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [inspected, gone]);
  if (shown === null) return null;
  return (
    <div
      className="h-full shrink-0 overflow-hidden transition-[width] ease-out"
      style={{ width: isOpen ? INSPECTOR_WIDTH : 0, transitionDuration: `${String(SLIDE_MS)}ms` }}
    >
      <div
        className="h-full transition-[transform,opacity] ease-out"
        style={{
          transitionDuration: `${String(SLIDE_MS)}ms`,
          width: INSPECTOR_WIDTH,
          transform: isOpen ? "none" : `translateX(${String(INSPECTOR_WIDTH)}px)`,
          opacity: isOpen ? 1 : 0,
        }}
      >
        {/* A different entry is a different inspector: nothing typed is carried over. */}
        <Inspector key={shown} entryId={shown} />
      </div>
    </div>
  );
}

function Diary() {
  const place = useStore(ui, (s) => s.place);
  const inspected = useStore(ui, (s) => s.inspected);
  const Place = PLACES[place];
  return (
    <div className="flex h-full">
      <Rail />
      <main className="columns-host flex h-full min-w-[340px] flex-1 flex-col bg-surface">
        <Place />
      </main>
      <InspectorColumn inspected={inspected} />
      <Console />
      <ChromeOverlay />
      <Toaster left={RAIL_WIDTH} right={CONSOLE_WIDTH} />
    </div>
  );
}

export function App() {
  useTheme();
  const mac = useAppState((s) => s.platform === "macos");
  useEffect(() => listenToKeys(mac), [mac]);
  useEffect(() => relayPlayer(), []);
  useEffect(() => followFailures(), []);
  useEffect(() => {
    const listening = events.inspect((entryId) => {
      uiActions.go("diary");
      uiActions.inspect(entryId);
    });
    return () => void listening.then((stop) => stop());
  }, []);
  useEffect(() => {
    void installMenus(mac);
  }, [mac]);
  const signedIn = useAppState((s) => s.account !== null);
  const mustChange = useAppState((s) => s.account?.mustChangePassword ?? false);
  useEffect(() => {
    if (!signedIn) uiActions.reset();
  }, [signedIn]);
  if (!signedIn || mustChange)
    return (
      <>
        {signedIn ? <Password /> : <SignIn />}
        <Toaster />
      </>
    );
  return <Diary />;
}
