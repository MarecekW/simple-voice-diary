// One entry in the timeline: its time in a column of its own at the left, and a card as tall as the
// recording is long. While it plays, a line travels up it.
import {
  formatDuration,
  isStrongTagColor,
  nameless,
  noteFrom,
  type PlacedEntry,
  toggleTag,
} from "@repo/core";
import { clsx } from "clsx";
import { CloudOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Tag } from "../generated/Tag";
import { useAppState, useDiary } from "../lib/app-state";
import { useFrame } from "../lib/frame";
import { useLastOpen } from "../lib/last-open";
import { searchActions } from "../lib/search";
import { useStore } from "../lib/store";
import { tagBackground } from "../lib/tag-colors";
import { ui, uiActions } from "../lib/ui";
import { playback, player } from "../player/state";
import { DotsKey, rowMenuHandlers } from "../ui/chrome";
import { Chip } from "../ui/kit";
import { handover } from "./handover";
import {
  CARD_GAP,
  NOTE_LINE,
  cardHeightOf,
  cardLines,
  entryChip,
  hasSecondLine,
  lengthOf,
  noteOf,
} from "./layout";
import { Marked } from "./marked";
import { entryMenu, isAway } from "./menu";

/** The lamp's colour of a card that plays: green while playing, amber while paused. */
type Mark = "ok" | "accent";
const MARK_TEXT: Record<Mark, string> = { ok: "text-ok", accent: "text-accent" };
const MARK_BG: Record<Mark, string> = { ok: "bg-ok", accent: "bg-accent" };
const MARK_BORDER: Record<Mark, string> = { ok: "border-ok", accent: "border-accent" };

/** A small waveform for an entry that has no name: a mark drawn from its id, not its sound. */
function NamelessBars({ entryId, colorClass }: { entryId: string; colorClass: string }) {
  return (
    <span className="flex items-center gap-[3px]">
      {nameless(entryId).map((level, index) => (
        <span
          // The bars never move or change: their place is their identity.
          key={index}
          className={clsx("w-[3px] rounded-[1px]", colorClass)}
          style={{ height: Math.max(3, level * 18) }}
        />
      ))}
    </span>
  );
}

/**
 * What has been played, tinted from the bottom up to a line that climbs the card (the list
 * runs newest first, so time runs upward). Only this follows the player's position, so the
 * rest of the list is not redrawn as it moves.
 */
function PlayFill({ colorClass }: { colorClass: string }) {
  const { status, duration } = useStore(player, (s) => ({
    status: s.status,
    duration: s.duration,
  }));
  const fill = useRef<HTMLSpanElement>(null);
  // Drawn every frame from where playback is, as the console's counter: the player's own
  // reports come a few times a second, which would move the line in steps.
  useFrame(() => {
    const played = duration > 0 ? Math.min(1, playback.livePosition() / duration) : 0;
    if (fill.current) fill.current.style.height = `${String(played * 100)}%`;
  }, status === "playing");
  useStore(player, (s) => s.scrubbing ?? s.elapsed);
  return (
    <span className="pointer-events-none absolute inset-0 flex flex-col justify-end">
      <span className={clsx("h-0.5 shrink-0", colorClass)} />
      <span ref={fill} className={clsx("shrink-0 opacity-[0.14]", colorClass)} />
    </span>
  );
}

export function EntryRow({ placed, tags }: { placed: PlacedEntry; tags: Tag[] }) {
  const { t } = useTranslation();
  const { entry } = placed;
  const { audio, serverAudio } = useDiary();
  const state = useAppState((s) => s);
  const away = isAway(state, entry.id);
  const isSelected = useStore(ui, (s) => s.selection === entry.id);
  const status = useStore(player, (s) => (s.entryId === entry.id ? s.status : "idle"));
  const search = useStore(ui, (s) => s.search);
  const isRecording = useAppState((s) => s.recording !== null || s.starting);
  const noteFind = search.inNote ? search.text : "";
  const [isHovered, setHovered] = useState(false);

  const length = lengthOf(entry.id, audio, serverAudio);
  const captured = audio.find((a) => a.entryId === entry.id);
  // The same object while nothing changes, so the last one can be kept while it fades out.
  const chip = useMemo(() => entryChip(entry, captured), [entry, captured]);
  const [shownChip, chipGone] = useLastOpen(chip);
  const second = hasSecondLine(placed, tags, chip !== null);
  const note = noteOf(entry);
  const ownHeight = cardHeightOf(length, second, note !== null);
  // Just recorded: it starts as the recording's card was, then glides to its own.
  const [arriving, setArriving] = useState(() => {
    const from = handover.get();
    return from?.entryId === entry.id ? from.height : null;
  });
  useEffect(() => {
    if (arriving === null) return;
    // Two frames: the first draws it as it arrives, the change after that is what slides.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        setArriving(null);
        handover.set(null);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [arriving]);
  const height = arriving ?? ownHeight;
  const noteLines = Math.max(1, Math.floor((height - cardLines(second, true).top) / NOTE_LINE));
  const isCurrent = status !== "idle";
  // Green while playing, amber while paused: the lamp's colours.
  const mark: Mark | null = isCurrent ? (status === "paused" ? "accent" : "ok") : null;
  const colorName = tags.find((tag) => tag.color !== null)?.color ?? null;
  const tint = placed.future ? null : (tagBackground(colorName) ?? null);
  // On a strongly coloured card everything written on it is light.
  const isStrong = tint !== null && isStrongTagColor(colorName);
  const ink = isStrong ? "text-on-tag-strong" : "text-ink";
  const faint = isStrong ? "text-on-tag-strong/80" : "text-muted";
  // On a coloured card the lamp's colour would be lost: what is written keeps the card's
  // ink there, and the edge and the fill say that it plays.
  const lit = tint === null && mark !== null ? MARK_TEXT[mark] : null;
  // One edge, and it says one thing: the lamp's colour while the card plays, ink while it
  // is the selected one, a stronger grey under the pointer. Playing goes before selected.
  const edge =
    arriving !== null
      ? "border-record"
      : mark !== null
        ? MARK_BORDER[mark]
        : isSelected
          ? "border-ink"
          : isHovered
            ? "border-muted"
            : "border-border";
  const edgeWidth = mark !== null || isSelected ? 2 : 1;
  const menu = () => entryMenu(entry, state, t);
  const rowMenu = rowMenuHandlers(entry.id, menu);

  return (
    <div className="flex items-start" style={{ height: height + CARD_GAP }}>
      <div className="flex w-14 shrink-0 flex-col gap-0.5 pt-[9px]">
        <span
          className={clsx(
            "font-mono text-caption tabular-nums transition-colors duration-[260ms]",
            mark === null ? "text-muted" : MARK_TEXT[mark],
          )}
        >
          {placed.time}
        </span>
      </div>
      <div
        className="relative min-w-0 flex-1"
        {...rowMenu}
        onMouseEnter={() => {
          setHovered(true);
        }}
        onMouseLeave={() => {
          setHovered(false);
          rowMenu.onMouseLeave();
        }}
      >
        <button
          type="button"
          onClick={() => {
            uiActions.select(entry.id);
            playback.playOrPause(entry.id);
          }}
          className={clsx(
            "relative flex w-full flex-col gap-1 overflow-hidden rounded-block px-3 py-2 text-left transition-[opacity,background-color,height] duration-[220ms] ease-out",
            tint ?? (placed.future ? "bg-surface" : "bg-card"),
            away ? "opacity-60" : "opacity-100",
          )}
          style={{ height }}
        >
          {mark !== null && <PlayFill colorClass={MARK_BG[mark]} />}
          <span className="relative flex h-5 shrink-0 items-center gap-2">
            {entry.title !== null ? (
              <span
                className={clsx(
                  "truncate text-body font-semibold transition-colors duration-[260ms]",
                  lit ?? ink,
                )}
              >
                <Marked text={entry.title} find={search.inName ? search.text : ""} />
              </span>
            ) : (
              <span aria-label={t("day.untitled")}>
                <NamelessBars
                  entryId={entry.id}
                  colorClass={
                    lit !== null && mark !== null
                      ? MARK_BG[mark]
                      : isStrong
                        ? "bg-on-tag-strong"
                        : "bg-muted/55"
                  }
                />
              </span>
            )}
            {/* Room for the three dots, which sit between the name and the length. */}
            <span className="min-w-11 flex-1" />
            <span className="flex min-w-[52px] items-center justify-end gap-[5px]">
              {/* Offline, a recording that is not here cannot play: it says so in the line
                  it already has, so the card keeps its height. */}
              {away && (
                <CloudOff
                  aria-label={t("entry.notOnMac")}
                  className={clsx("size-[11px]", faint)}
                  strokeWidth={2.6}
                />
              )}
              <span className={clsx("font-mono text-caption tabular-nums", faint)}>
                {length === null ? "" : formatDuration(length)}
              </span>
            </span>
          </span>
          {/* The room of the tags, which stand over the card: each is a key of its own. */}
          {second && <span className="h-[18px] shrink-0" />}
          {/* The note, as many lines of it as the card has room for. */}
          {note !== null && (
            <span
              className={clsx("relative w-full text-caption leading-4", faint)}
              style={{
                display: "-webkit-box",
                WebkitBoxOrient: "vertical",
                WebkitLineClamp: noteLines,
                overflow: "hidden",
              }}
            >
              <Marked text={noteFrom(note, noteFind)} find={noteFind} />
            </span>
          )}
          {/* Where the recording is on its way to the server: in the card's bottom corner. */}
          {shownChip !== null && (
            <span
              className={clsx(
                "absolute bottom-1.5 right-3 transition-opacity duration-[220ms] ease-out",
                chip !== null ? "animate-[fade_220ms_ease-out] opacity-100" : "opacity-0",
              )}
              onTransitionEnd={() => {
                if (chip === null) chipGone();
              }}
            >
              <Chip label={t(shownChip.label)} tone={shownChip.tone} />
            </span>
          )}
        </button>
        <span
          className={clsx(
            "pointer-events-none absolute inset-0 rounded-block transition-[border-color,height] duration-[220ms] ease-out",
            edge,
            placed.future ? "border-dashed" : "border-solid",
          )}
          style={{ borderWidth: edgeWidth, height }}
        />
        {second && (
          <span
            className={clsx(
              "pointer-events-none absolute left-3 right-3 top-8 flex h-[18px] items-center gap-1.5 overflow-hidden transition-opacity duration-[220ms]",
              away ? "opacity-60" : "opacity-100",
            )}
          >
            {tags.map((tag) => (
              <button
                key={tag.name}
                type="button"
                aria-label={t("search.forTag", { tag: tag.displayName })}
                // Looked for already, or something is being recorded.
                disabled={isRecording || search.tags.includes(tag.name)}
                onClick={() => searchActions.look(toggleTag(search, tag.name))}
                className={clsx(
                  "group/tag pointer-events-auto relative shrink-0 overflow-hidden rounded-pill px-2 py-px text-[11px]",
                  tint !== null
                    ? "bg-card text-ink"
                    : clsx(
                        tagBackground(tag.color) ?? "bg-sunken",
                        isStrongTagColor(tag.color) ? "text-on-tag-strong" : "text-ink",
                      ),
                )}
              >
                <span className="absolute inset-0 bg-current opacity-0 transition-opacity duration-[120ms] group-hover/tag:group-enabled/tag:opacity-[0.14]" />
                <span className="relative">{tag.displayName}</span>
              </button>
            ))}
            {placed.recordedLater && (
              <span className={clsx("text-caption", faint)}>{t("entry.recordedLater")}</span>
            )}
          </span>
        )}
        {/* What can be done with the entry, behind three dots, in the card's own ink. */}
        <span className="absolute right-[68px] top-1">
          <DotsKey
            label={t("entry.actions")}
            inkClass={isStrong ? "text-on-tag-strong" : "text-muted"}
            menu={menu}
          />
        </span>
      </div>
    </div>
  );
}
