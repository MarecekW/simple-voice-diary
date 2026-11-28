import { clsx } from "clsx";
import { Circle, Pencil, Square, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useAppState } from "../lib/app-state";
import { core } from "../lib/ipc";
import { playback } from "../player/state";
import { Key } from "../ui/kit";
import { ConsoleKey, ICON, Legend, REC_STARTING } from "./parts";

/**
 * The recorder: three keys that never move. REC is the largest key in the window; while a
 * recording runs it is STOP, in the same place, and the trash and the pencil beside it light
 * up. What the recording is doing is in the display.
 */
export function Recorder() {
  const { t } = useTranslation();
  const isRecording = useAppState((s) => s.recording !== null);
  const starting = useAppState((s) => s.starting);
  return (
    <div className="flex h-[70px] shrink-0 items-end justify-between">
      <ConsoleKey
        icon={<Trash2 className={clsx(ICON, "text-record")} />}
        legend={t("deck.discard")}
        width={52}
        disabled={!isRecording}
        onClick={() => void core.stopRecording("discard")}
      />
      <div className="flex flex-col items-center gap-1">
        <Key
          kind="record"
          height={52}
          width={120}
          aria-label={t(isRecording ? "menubar.stop" : "menubar.record")}
          onClick={() => {
            // Nothing plays into an open microphone.
            if (!isRecording) playback.stop();
            void core.toggleRecording();
          }}
        >
          {isRecording ? (
            <Square className="size-4" fill="currentColor" strokeWidth={0} />
          ) : (
            <Circle
              className={clsx("size-4", starting && REC_STARTING)}
              fill="currentColor"
              strokeWidth={0}
            />
          )}
        </Key>
        <Legend text={t(isRecording ? "deck.stop" : "deck.rec")} />
      </div>
      <ConsoleKey
        icon={<Pencil className={clsx(ICON, "text-info")} />}
        legend={t("deck.name")}
        width={52}
        disabled={!isRecording}
        // Saved, and the core opens it in the inspector to be named.
        onClick={() => void core.stopRecording("saveAndName")}
      />
    </div>
  );
}
