// What the display draws every frame: the counters, the seek bar and the level meter. They
// write to the page themselves (refs, `requestAnimationFrame`) instead of making React draw
// the console again many times a second.
import { formatDuration } from "@repo/core";
import { clsx } from "clsx";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { clock } from "../lib/format";
import { useFrame } from "../lib/frame";
import { events } from "../lib/ipc";
import { useStore } from "../lib/store";
import { playback, player } from "../player/state";

const BARS = 58;

const COUNTER = "h-[34px] font-mono text-display font-medium leading-[34px] tabular-nums";

/** The display's counter while playing: where playback is, in hundredths. */
export function PlayCounter({ className = COUNTER }: { className?: string }) {
  const status = useStore(player, (s) => s.status);
  const text = useRef<HTMLDivElement>(null);
  useFrame(() => {
    if (text.current) {
      text.current.textContent = clock(status === "idle" ? 0 : playback.livePosition());
    }
  }, status === "playing");
  // Scrubbing and seeking change the place without playing: drawn again then too.
  useStore(player, (s) => s.scrubbing ?? s.elapsed);
  return (
    <div ref={text} className={clsx(className, status === "idle" ? "text-muted/60" : "text-ink")} />
  );
}

/** The display's counter while recording: how long since it began, running. */
export function RecordCounter({
  since,
  className = COUNTER,
}: {
  since: number;
  className?: string;
}) {
  const text = useRef<HTMLDivElement>(null);
  useFrame(() => {
    if (text.current) text.current.textContent = clock((Date.now() - since) / 1000);
  }, true);
  return <div ref={text} className={clsx(className, "text-ink")} />;
}

/**
 * The entry's length as a row of bars, lit up to where playback is. A click jumps there; a
 * drag takes the playhead along and playback goes on from where it is let go. Under it,
 * where playback is (or, while the pointer is on the bar, where a click would go) and how
 * much is left.
 */
export function SeekBar({ lamp }: { lamp: string }) {
  const { t } = useTranslation();
  useStore(player, (s) => s.scrubbing ?? s.elapsed);
  const state = useStore(player, (s) => ({
    status: s.status,
    duration: s.duration,
    seekable: s.seekable,
    scrubbing: s.scrubbing,
  }));
  const [hovered, setHovered] = useState<number | null>(null);
  const bars = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLSpanElement>(null);
  const left = useRef<HTMLSpanElement>(null);
  const isLive = state.seekable && state.duration > 0 && state.status !== "idle";
  const dragging = useRef(false);

  useFrame(() => {
    const shown = state.status === "idle" ? 0 : playback.livePosition();
    const lit = state.duration > 0 ? Math.round((shown / state.duration) * BARS) : 0;
    const children = bars.current?.children ?? [];
    for (let index = 0; index < children.length; index += 1) {
      const bar = children[index] as HTMLElement;
      const on = index < lit;
      bar.style.height = on ? "18px" : "12px";
      bar.style.backgroundColor = on ? lamp : "";
    }
    if (done.current) done.current.textContent = formatDuration((hovered ?? shown) * 1000);
    if (left.current) {
      left.current.textContent = `−${formatDuration(Math.max(0, state.duration - shown) * 1000)}`;
    }
  }, state.status === "playing");

  const at = (event: React.PointerEvent<HTMLDivElement>): number => {
    const frame = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - frame.left) / frame.width;
    return Math.max(0, Math.min(state.duration, share * state.duration));
  };

  return (
    <div aria-label={t("console.seek")} className="flex flex-col gap-1">
      <div
        ref={bars}
        className={clsx(
          "flex h-[22px] items-center gap-0.5 transition-opacity duration-200",
          isLive ? "opacity-100" : "opacity-50",
        )}
        onPointerDown={(e) => {
          if (!isLive) return;
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          playback.scrub(at(e));
        }}
        onPointerMove={(e) => {
          if (dragging.current) playback.scrub(at(e));
          setHovered(isLive ? at(e) : null);
        }}
        onPointerUp={() => {
          dragging.current = false;
          playback.endScrub();
        }}
        onPointerLeave={() => setHovered(null)}
      >
        {Array.from({ length: BARS }, (_, index) => (
          <span
            key={index}
            className="h-3 flex-1 rounded-[1px] bg-border transition-[height] duration-75"
          />
        ))}
      </div>
      <div
        className={clsx(
          "flex h-3.5 justify-between font-mono text-[11px] tabular-nums transition-opacity duration-200",
          state.status === "idle" ? "opacity-0" : "opacity-100",
        )}
      >
        {/* Said in the display, not in a tag that floats over it. */}
        <span
          ref={done}
          className={state.scrubbing !== null || hovered !== null ? "text-accent" : "text-muted"}
        />
        <span ref={left} className="text-muted" />
      </div>
    </div>
  );
}

/**
 * The level meter of a recording: the last moments of the microphone's level, as the core
 * sends it twenty times a second. It is always drawn; with no recording it lies flat.
 */
export function LevelMeter({
  isLive,
  count = BARS,
  height = 22,
}: {
  isLive: boolean;
  count?: number;
  height?: number;
}) {
  const bars = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const levels: number[] = Array.from({ length: count }, () => 0);
    const draw = () => {
      const children = bars.current?.children ?? [];
      for (let index = 0; index < children.length; index += 1) {
        (children[index] as HTMLElement).style.height =
          `${String(Math.max(2, (levels[index] ?? 0) * height))}px`;
      }
    };
    draw();
    if (!isLive) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void events
      .level((level) => {
        levels.shift();
        levels.push(Math.max(0.08, level));
        draw();
      })
      .then((unlisten) => {
        if (gone) unlisten();
        else stop = unlisten;
      });
    return () => {
      gone = true;
      stop?.();
    };
  }, [isLive, count, height]);
  return (
    <div ref={bars} className="flex items-center gap-0.5" style={{ height }}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className={clsx("flex-1 rounded-[1px]", isLive ? "bg-record" : "bg-border")}
          style={{ height: 2 }}
        />
      ))}
    </div>
  );
}
