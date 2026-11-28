// Record from anywhere: the global hotkey, chosen and cleared here. There is no default: any
// default would take a key from some other app.
import { clsx } from "clsx";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppState } from "../lib/app-state";
import { core } from "../lib/ipc";
import { system } from "../lib/system";
import { toast } from "../lib/toast";
import { Key, Line, Panel } from "../ui/kit";
import { shortcutLabel, shortcutOf } from "./shortcut";

/** The field that records a shortcut: a click, then the keys. Escape stops listening. */
function Recorder({ mac }: { mac: boolean }) {
  const { t } = useTranslation();
  const hotkey = useAppState((s) => s.prefs.hotkey);
  const [listening, setListening] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        setListening(true);
      }}
      onBlur={() => {
        setListening(false);
      }}
      onKeyDown={(e) => {
        if (!listening) return;
        // The keys are this field's while it listens: none reaches the window's keys.
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          setListening(false);
          return;
        }
        const shortcut = shortcutOf(e, mac);
        if (shortcut === null) return;
        setListening(false);
        void core.setHotkey(shortcut).then((taken) => {
          if (!taken) toast.error(t("toast.hotkey"), t("hotkey.taken"));
        });
      }}
      className={clsx(
        "flex h-7 min-w-[150px] items-center justify-center rounded-control border px-2.5 font-mono text-caption transition-colors duration-150",
        listening ? "border-accent bg-surface text-accent" : "border-border bg-surface text-ink",
      )}
    >
      {listening
        ? t("hotkey.listening")
        : hotkey === null
          ? t("hotkey.placeholder")
          : shortcutLabel(hotkey, mac)}
    </button>
  );
}

export function HotkeyPanel() {
  const { t } = useTranslation();
  const mac = useAppState((s) => s.platform === "macos");
  const hasHotkey = useAppState((s) => s.prefs.hotkey !== null);
  const held = useAppState((s) => s.hotkeyHeld);
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    void system.globalHotkeyAvailable().then(setAvailable);
    // The app that held it may have let it go.
    void core.takeHotkey();
  }, []);
  return (
    <Panel title={t("menu.hotkey")}>
      <Line label={t("menu.hotkeyRecord")} isLast>
        {available && <Recorder mac={mac} />}
        {/* Off again: no key records from anywhere. */}
        <Key
          kind="flat"
          height={28}
          disabled={!hasHotkey}
          onClick={() => void core.setHotkey(null)}
        >
          {t("menu.hotkeyClear")}
        </Key>
      </Line>
      <p
        className={clsx(
          "px-3 pb-2.5 text-caption",
          available && held ? "text-accent" : "text-muted",
        )}
      >
        {!available ? t("hotkey.wayland") : held ? t("hotkey.held") : t("menu.hotkeyNote")}
      </p>
    </Panel>
  );
}
