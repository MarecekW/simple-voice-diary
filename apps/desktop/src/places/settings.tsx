// Settings, all in view at once: the account at the left, what the app does and how it looks at the
// right. Nothing is behind a tab.
import { useTranslation } from "react-i18next";

import { useAppState } from "../lib/app-state";
import { AppPanel } from "../settings/app-panel";
import { HotkeyPanel } from "../settings/hotkey";
import { KeptPanel } from "../settings/kept";
import { MicrophonePanel } from "../settings/microphone";
import {
  AboutPanel,
  AccountPanel,
  AppearancePanel,
  PasswordPanel,
  PlaybackPanel,
  SessionPanel,
} from "../settings/panels";
import { UpdatePanel } from "../settings/version";
import { Columns, PlaceBar } from "../ui/kit";

export function SettingsPlace() {
  const { t } = useTranslation();
  const update = useAppState((s) => s.update);
  return (
    <div className="flex h-full flex-col">
      <PlaceBar title={t("menu.title")} />
      <div className="flex-1 overflow-y-auto p-5">
        <Columns
          left={
            <>
              <AccountPanel />
              <PasswordPanel />
              <SessionPanel />
              <AppPanel />
            </>
          }
          right={
            <>
              {update && <UpdatePanel update={update} />}
              <PlaybackPanel />
              <KeptPanel />
              <MicrophonePanel />
              <AppearancePanel />
              <HotkeyPanel />
              <AboutPanel />
            </>
          }
        />
      </div>
    </div>
  );
}
