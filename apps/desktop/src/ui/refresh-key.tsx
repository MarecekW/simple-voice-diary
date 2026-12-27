import { clsx } from "clsx";
import { RotateCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { appState } from "../lib/app-state";
import { core } from "../lib/ipc";
import { Key } from "./kit";

/** Asks the server for what is new. Its arrow turns until that is done, always in whole turns. */
export function RefreshKey() {
  const { t } = useTranslation();
  const [isTurning, setTurning] = useState(false);
  return (
    <Key
      kind="flat"
      height={36}
      width={36}
      aria-label={t("common.refresh")}
      title={t("common.refresh")}
      onClick={() => {
        setTurning(true);
        void core.syncNow();
      }}
    >
      <RotateCw
        className={clsx("size-4", isTurning && "animate-[spin_700ms_linear_infinite]")}
        strokeWidth={2.2}
        onAnimationIteration={() => {
          if (appState.get()?.syncing !== true) setTurning(false);
        }}
      />
    </Key>
  );
}
