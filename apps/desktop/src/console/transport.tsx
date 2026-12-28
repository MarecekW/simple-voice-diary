// The console's keys for playing, in two rows: the transport, and the speeds with MORE.
import { foundQueue } from "@repo/core";
import { clsx } from "clsx";
import {
  Ellipsis,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  SquareCheck,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { useAppState, useDiary } from "../lib/app-state";
import { chromeActions } from "../lib/chrome";
import { useNow } from "../lib/dates";
import { formatRate } from "../lib/format";
import { useFound } from "../lib/search";
import { useStore } from "../lib/store";
import { core } from "../lib/ipc";
import { playback, player } from "../player/state";
import { menuHeight } from "../ui/chrome";
import { Key } from "../ui/kit";
import { ConsoleKey, FILLED, ICON, Legend } from "./parts";

const RATES = [1, 1.25, 1.5, 2];

/** The circular arrow with its 15 seconds in it. */
function Skip15({ forward }: { forward: boolean }) {
  const Arrow = forward ? RotateCw : RotateCcw;
  return (
    <span className="relative flex size-[18px] items-center justify-center text-ink">
      <Arrow className="absolute inset-0 size-[18px]" strokeWidth={1.6} />
      <span className="font-mono text-[7px] font-bold leading-none">{15}</span>
    </span>
  );
}

export function Transport() {
  const { t } = useTranslation();
  const recording = useAppState((s) => s.recording !== null);
  const { entries } = useDiary();
  const { status, seekable } = useStore(player, (s) => ({
    status: s.status,
    seekable: s.seekable,
  }));
  const isPlaying = status !== "idle";
  const canSeek = isPlaying && seekable;
  const found = useFound();
  const now = useNow();
  const listedForPlay =
    found === null ? entries.some((e) => e.deletedAt === null) : foundQueue(found, now).length > 0;
  return (
    <div className="flex h-[60px] shrink-0 items-start justify-between">
      <ConsoleKey
        icon={<SkipBack className={clsx(ICON, "text-brand")} {...FILLED} />}
        legend={t("deck.back")}
        disabled={!isPlaying}
        onClick={() => playback.previous()}
      />
      <ConsoleKey
        icon={<Skip15 forward={false} />}
        legend={t("console.back15")}
        disabled={!canSeek}
        onClick={() => playback.rewind(15)}
      />
      {status === "playing" || status === "loading" ? (
        <ConsoleKey
          icon={<Pause className={clsx(ICON, "text-accent")} {...FILLED} />}
          legend={t("deck.pause")}
          width={80}
          onClick={() => playback.pause()}
        />
      ) : (
        <ConsoleKey
          icon={<Play className={clsx(ICON, "text-ok")} {...FILLED} />}
          legend={t("deck.play")}
          width={80}
          disabled={recording || (!listedForPlay && status !== "paused")}
          onClick={() => playback.playPause()}
        />
      )}
      <ConsoleKey
        icon={<Square className={clsx(ICON, "text-ink")} {...FILLED} />}
        legend={t("deck.stop")}
        disabled={!isPlaying}
        onClick={() => playback.stop()}
      />
      <ConsoleKey
        icon={<Skip15 forward />}
        legend={t("console.forward15")}
        disabled={!canSeek}
        onClick={() => playback.forward(15)}
      />
      <ConsoleKey
        icon={<SkipForward className={clsx(ICON, "text-brand")} {...FILLED} />}
        legend={t("deck.next")}
        disabled={!isPlaying}
        onClick={() => playback.next()}
      />
    </div>
  );
}

/**
 * The speeds, as keys of the same make as the transport's and wider, each with a lamp that is
 * lit on the one chosen; and MORE, for what is set once and left.
 */
export function Speeds() {
  const { t } = useTranslation();
  const recording = useAppState((s) => s.recording !== null || s.starting);
  const hifi = useAppState((s) => s.prefs.hifi);
  const { entries } = useDiary();
  const state = useStore(player, (s) => ({
    rate: s.rate,
    status: s.status,
    autoplay: s.autoplay,
    autoplayDays: s.autoplayDays,
  }));
  const listedForPlay = entries.some((e) => e.deletedAt === null);
  const tick = (on: boolean) => (on ? <SquareCheck strokeWidth={2} /> : <Square strokeWidth={2} />);
  const openMore = (event: React.MouseEvent<HTMLButtonElement>) => {
    const frame = event.currentTarget.getBoundingClientRect();
    const width = 320;
    const actions = [
      {
        id: "autoplay",
        label: t("deck.autoplay"),
        icon: tick(state.autoplay),
        tone: state.autoplay ? ("ok" as const) : ("plain" as const),
        run: () => playback.setAutoplay(!state.autoplay),
      },
      {
        id: "autoplayDays",
        label: t("deck.autoplayDays"),
        icon: tick(state.autoplay && state.autoplayDays),
        tone: state.autoplay && state.autoplayDays ? ("ok" as const) : ("plain" as const),
        isOff: !state.autoplay,
        run: () => playback.setAutoplayDays(!state.autoplayDays),
      },
      {
        id: "hifi",
        label: t("deck.recordHifi"),
        icon: tick(hifi),
        tone: hifi ? ("ok" as const) : ("plain" as const),
        // A recording keeps the quality it began with.
        isOff: recording,
        run: () => void core.chooseHifi(!hifi),
      },
      {
        id: "nextDay",
        label: t("deck.nextDay"),
        icon: <FastForward />,
        isOff: state.status === "idle" || recording,
        run: () => playback.playNextDay(),
      },
      {
        id: "randomDay",
        label: t("deck.randomDay"),
        icon: <Shuffle />,
        isOff: !listedForPlay || recording,
        run: () => playback.playRandomDay(),
      },
    ];
    // Over the key, ending at its right edge: the menu is taller than the room under it.
    const menu = { id: "more", title: t("deck.more"), width, actions };
    chromeActions.open(menu, frame.right - width, frame.top - menuHeight(menu) - 4);
  };
  return (
    <div className="flex h-[60px] shrink-0 items-start justify-between">
      <div className="flex flex-col items-center gap-1">
        <div className="flex gap-2">
          {RATES.map((rate) => (
            <Key
              key={rate}
              kind="hard"
              height={44}
              width={66}
              aria-label={t("deck.rate", { rate: formatRate(rate) })}
              aria-pressed={rate === state.rate}
              onClick={() => playback.setRate(rate)}
            >
              <span className="flex flex-col items-center gap-[3px]">
                {/* The lamp: this is the speed in use (and of what plays next, when idle). */}
                <span
                  className={clsx(
                    "h-[3px] w-[18px] rounded-[1.5px] transition-colors duration-[180ms]",
                    rate === state.rate ? "bg-accent" : "bg-border",
                  )}
                />
                <span className="font-mono text-[13px] font-medium">
                  {t("deck.rate", { rate: formatRate(rate) })}
                </span>
              </span>
            </Key>
          ))}
        </div>
        <Legend text={t("deck.speed")} />
      </div>
      <ConsoleKey
        icon={<Ellipsis className={ICON} strokeWidth={2.4} />}
        legend={t("deck.more")}
        width={52}
        onClick={openMore}
      />
    </div>
  );
}
