// Where the app lives on this computer: in the menu bar and in the Dock (the Mac's), opened at
// login.
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { LoginItem } from "../generated/LoginItem";
import { useAppState } from "../lib/app-state";
import { system } from "../lib/system";
import { toast } from "../lib/toast";
import { Panel, Toggle } from "../ui/kit";

export function AppPanel() {
  const { t } = useTranslation();
  const prefs = useAppState((s) => s.prefs);
  const mac = useAppState((s) => s.platform === "macos");
  // Read from the system when the panel shows and after each change.
  const loginItem = useQuery({ queryKey: ["loginItem"], queryFn: system.loginItem, staleTime: 0 });
  const login: LoginItem = loginItem.data ?? "off";
  return (
    <Panel title={t("menu.appPlace")}>
      {mac && (
        <>
          <Toggle
            label={t("menu.showInMenuBar")}
            isOn={prefs.showInMenuBar}
            change={(on) => void system.showInMenuBar(on)}
          />
          <Toggle
            label={t("menu.showInDock")}
            isOn={prefs.showInDock}
            change={(on) => void system.showInDock(on)}
          />
        </>
      )}
      {/* What closing the window does, said for the way the app is set up now. */}
      <p className="border-b border-border p-3 text-caption text-muted">
        {t(!mac || prefs.showInMenuBar ? "menu.closeNote.menuBar" : "menu.closeNote.dock")}
      </p>
      <div className={login === "unavailable" ? "pointer-events-none opacity-45" : undefined}>
        <Toggle
          label={t("menu.openAtLogin")}
          isOn={login === "on"}
          isLast
          change={(on) => {
            void system.openAtLogin(on).then(async (done) => {
              if (!done) toast.error(t("toast.openAtLogin"), t("menu.loginNote.failed"));
              await loginItem.refetch();
            });
          }}
        />
      </div>
      {login === "unavailable" && (
        // It belongs to the line above it: no rule between them, and air under it.
        <p className="-mt-1 px-3 pb-3 text-caption text-muted">
          {t("menu.loginNote.notInApplications")}
        </p>
      )}
    </Panel>
  );
}
