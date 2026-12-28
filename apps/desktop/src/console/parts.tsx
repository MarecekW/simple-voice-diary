// The pieces of the console the panel beside the menu bar draws too. Importing them starts
// nothing: the player itself is the diary window's (`startPlayer`).
import { clsx } from "clsx";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Hint } from "../generated/Hint";
import { useAppState } from "../lib/app-state";
import type { PlayerStatus } from "../player/state";
import { Key } from "../ui/kit";

export const ICON = "size-[15px]";
export const FILLED = { fill: "currentColor", strokeWidth: 1.5 };

/** Lamp colours, as CSS colours for what is drawn every frame and as classes for the lamp. */
export const LAMP = {
  record: { css: "rgb(var(--color-record))", className: "bg-record" },
  ok: { css: "rgb(var(--color-ok))", className: "bg-ok" },
  accent: { css: "rgb(var(--color-accent))", className: "bg-accent" },
  muted: { css: "rgb(var(--color-muted))", className: "bg-muted" },
};

/**
 * The lamp while the microphone opens, before the recording begins: red and beating, so a
 * press on REC is answered at once.
 */
export function startingLamp(t: (key: string) => string) {
  return {
    ...LAMP.record,
    className: "bg-record animate-[beat_0.7s_ease-in-out_infinite]",
    word: t("status.starting"),
  };
}

/** REC's mark: beating while the microphone opens. */
export const REC_STARTING = "animate-[beat_0.7s_ease-in-out_infinite]";

/** What the display's main line says after something happened. */
export const HINT_LINE: Record<Hint, string> = {
  none: "",
  saved: "record.saved",
  discarded: "record.cancelled",
  tooShort: "record.tooShortClick",
  endedSaved: "record.endedSaved",
  permissionDenied: "record.permissionDeniedMac",
  lowStorage: "record.lowStorage",
  failed: "errors.generic",
  allowedPressAgain: "record.allowedPressAgain",
  signInFirst: "record.signInFirst",
  microphoneSilent: "record.microphoneSilent",
};

/**
 * HI-FI, while the Hi-Fi quality is on: a plate with the letters cut out of it, as on the face of
 * a stereo. It says what records now, or what will. Off, it takes no room.
 */
export function HifiBadge() {
  const { t } = useTranslation();
  const on = useAppState((s) => s.recording?.hifi ?? s.prefs.hifi);
  return (
    <span
      aria-hidden={!on}
      className={clsx(
        "flex shrink-0 overflow-hidden transition-all duration-200",
        // Off, the row's gap before it goes too.
        on ? "w-[46px]" : "-ml-2 w-0 opacity-0",
      )}
    >
      <span className="w-[46px] shrink-0 rounded-[2px] bg-ink text-center font-mono text-[10px] font-medium uppercase leading-[15px] tracking-[0.8px] text-card">
        {t("deck.hifi")}
      </span>
    </span>
  );
}

export function Legend({ text }: { text: string }) {
  return (
    <span className="block whitespace-nowrap font-mono text-[10px] font-medium uppercase leading-3 tracking-[0.2px] text-muted">
      {text}
    </span>
  );
}

/** A key of the console: a neutral hard key with its symbol and a small legend under it. */
export function ConsoleKey({
  icon,
  legend,
  width = 44,
  height = 44,
  disabled = false,
  onClick,
}: {
  icon: ReactNode;
  legend: string;
  width?: number;
  height?: number;
  disabled?: boolean;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <div className="flex flex-col items-center gap-1" style={{ width }}>
      <Key
        kind="hard"
        height={height}
        width={width}
        disabled={disabled}
        aria-label={legend}
        onClick={onClick}
      >
        {icon}
      </Key>
      {/* The legend may be a little wider than its key; it does not make the key's place wider. */}
      <span
        className={clsx(
          "block transition-opacity duration-[180ms]",
          disabled ? "opacity-60" : "opacity-100",
        )}
      >
        <Legend text={legend} />
      </span>
    </div>
  );
}

export function lampOf(
  status: PlayerStatus,
  fetched: number | null,
  t: (key: string, values?: Record<string, unknown>) => string,
) {
  switch (status) {
    case "playing":
      return { ...LAMP.ok, word: t("status.playing") };
    case "paused":
      return { ...LAMP.accent, word: t("status.paused") };
    case "loading":
      // Fetching the entry's copy: how far, instead of a bare LOAD.
      return {
        ...LAMP.muted,
        word:
          fetched === null
            ? t("status.loading")
            : t("console.fetching", { percent: Math.floor(fetched * 100) }),
      };
    case "idle":
      return { ...LAMP.muted, word: t("status.ready") };
  }
}
