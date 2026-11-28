// Which microphone records: the system's, or one chosen here. Chosen from a menu at the key, which
// lists what is connected now.
import { useQuery } from "@tanstack/react-query";
import { clsx } from "clsx";
import { Check, ChevronsUpDown, Mic } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useAppState } from "../lib/app-state";
import { type MenuAction, chromeActions } from "../lib/chrome";
import { core } from "../lib/ipc";
import { microphoneSettings, open, system } from "../lib/system";
import { Chip, Key, Line, Panel } from "../ui/kit";

const MENU_WIDTH = 300;

export function MicrophonePanel() {
  const { t } = useTranslation();
  const chosen = useAppState((s) => s.prefs.microphone);
  const allowed = useAppState((s) => s.permission === "granted");
  const platform = useAppState((s) => s.platform);
  // What is connected now, asked again each time the panel shows and the menu opens.
  const microphones = useQuery({
    queryKey: ["microphones"],
    queryFn: async () => ({
      connected: await core.microphones(),
      system: await system.defaultMicrophone(),
    }),
    staleTime: 0,
  });
  const connected = microphones.data?.connected ?? [];

  const isMissing = chosen !== null && !connected.some((m) => m.id === chosen.id);
  const pane = microphoneSettings(platform);

  const openMenu = async (frame: DOMRect) => {
    const now = (await microphones.refetch()).data?.connected ?? connected;
    const actions: MenuAction[] = [
      {
        id: "system",
        label: t("menu.microphoneSystem"),
        icon: chosen === null ? <Check /> : <Mic />,
        tone: chosen === null ? "ok" : "plain",
        run: () => void core.chooseMicrophone(null),
      },
      ...now.map((mic): MenuAction => ({
        id: mic.id,
        label: mic.name,
        icon: chosen?.id === mic.id ? <Check /> : <Mic />,
        tone: chosen?.id === mic.id ? "ok" : "plain",
        run: () => void core.chooseMicrophone(mic),
      })),
    ];
    chromeActions.open(
      { id: "microphone", title: t("menu.microphone"), width: MENU_WIDTH, actions },
      frame.right - MENU_WIDTH,
      frame.bottom + 2,
    );
  };

  return (
    <Panel title={t("menu.microphone")}>
      <Line label={t("menu.microphonePermission")}>
        <Chip
          label={t(allowed ? "menu.microphoneAllowed" : "menu.microphoneNotAllowed")}
          tone={allowed ? "ok" : "warn"}
        />
        {!allowed && pane !== null && (
          <Key
            kind="flat"
            height={28}
            inset={10}
            onClick={() => {
              open(pane);
            }}
          >
            {t("menu.microphoneSettings")}
          </Key>
        )}
      </Line>
      <Line label={t("menu.microphoneUsed")} isLast>
        <Key
          kind="flat"
          height={28}
          inset={10}
          onClick={(e) => {
            void openMenu(e.currentTarget.getBoundingClientRect());
          }}
        >
          <span className="max-w-[180px] truncate">
            {chosen?.name ?? t("menu.microphoneSystem")}
          </span>
          <ChevronsUpDown className="size-3" strokeWidth={2.6} />
        </Key>
      </Line>
      {/* A fixed line: what is said here changes, the panel does not. */}
      <p
        className={clsx(
          "line-clamp-2 min-h-8 px-3 pb-2 text-caption transition-colors duration-200",
          isMissing ? "text-accent" : "text-muted",
        )}
      >
        {isMissing
          ? t("menu.microphoneMissing")
          : chosen === null
            ? t("menu.microphoneSystemNote", { name: microphones.data?.system?.name ?? "–" })
            : t("menu.microphoneNote")}
      </p>
    </Panel>
  );
}
