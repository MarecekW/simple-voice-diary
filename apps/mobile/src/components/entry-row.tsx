import {
  formatDuration,
  isStrongTagColor,
  nameless,
  noteFrom,
  type PlacedEntry,
  type SearchQuery,
  type Tag,
} from "@repo/core";
import { GripVertical } from "lucide-react-native";
import { use, useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { Marked } from "~/components/marked";
import { RowHeight } from "~/components/row-height";
import { noteLines, TAG_LINE } from "~/lib/card-room";
import { useTextScale } from "~/lib/text-scale";
import { Chip } from "~/components/ui/chip";
import { Mono, Text } from "~/components/ui/text";
import { cn } from "~/lib/cn";
import { grip } from "~/lib/haptics";
import {
  getPlayerSnapshot,
  playProgress,
  playProgressEntry,
  scrubBy,
  scrubEnd,
  scrubStart,
  subscribePlayer,
} from "~/lib/player";
import { usePalette, type Palette } from "~/lib/theme";

/** The width of the column at the left that holds each entry's time. */
export const TIME_COLUMN = 52;
/** The space under each card, inside its row. */
export const ROW_GAP = 6;

/** Where a row is on the screen. */
export type RowRect = { x: number; y: number; width: number; height: number };

/** The tag colours as palette entries: five pale ones, five strong ones. */
export const TAG_COLORS: Record<string, keyof Palette> = {
  sage: "tagSage",
  sky: "tagSky",
  lavender: "tagLavender",
  peach: "tagPeach",
  sand: "tagSand",
  forest: "tagForest",
  ocean: "tagOcean",
  violet: "tagViolet",
  rust: "tagRust",
  gold: "tagGold",
};
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
/** How long an entry takes to take up, or let go of, the colour of being played. */
const MARK_FADE_MS = 260;

/**
 * One entry in the timeline: its time in a column of its own at the left, and a card as tall
 * as the recording is long (`cardHeightFor`). While it plays, a line with the elapsed time in the
 * time column travels down the card.
 */
export function EntryRow({
  placed,
  height,
  durationMs,
  pending,
  conflict,
  tags,
  find,
  play,
  enlarged = false,
  live = false,
  away = false,
  onPress,
  onHold,
}: {
  placed: PlacedEntry;
  /** The card's height (`cardHeightFor`). */
  height: number;
  /** The recording's length when this device knows it. */
  durationMs: number | undefined;
  /** The recording has not reached the server yet. */
  pending: boolean;
  /** The server refused this recording; it is kept here. */
  conflict: boolean;
  /** The entry's tags, for their names and colours. */
  tags: Tag[];
  /** What is looked for, to be marked in the name and the note. */
  find?: SearchQuery | undefined;
  /** This entry is the one in the player: being played, or stopped on with PAUSE. */
  play?: "playing" | "paused" | undefined;
  /**
   * The entry is the one brought to the front by a hold: it floats over the list, and if
   * it is playing, its elapsed-time bubble becomes a handle that drags the playhead, as in
   * a song or a voice message.
   */
  enlarged?: boolean;
  /** Its audio is not on this phone and the server is out of reach: it cannot play now. */
  away?: boolean;
  /** This entry is being recorded right now: it is shown in red until it is saved. */
  live?: boolean;
  /** A tap plays from this entry on, or pauses it if it is the one playing. */
  onPress?: () => void;
  /** A hold brings the entry to the front; it is told where on the screen the row is. */
  onHold?: (rect: RowRect) => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const textScale = useTextScale();
  const { entry } = placed;
  const noteFind = find?.inNote === true ? find.text : "";
  const row = useRef<ComponentRef<typeof View>>(null);
  const seekable = useSyncExternalStore(subscribePlayer, () => getPlayerSnapshot().seekable);
  const tintToken = tags
    .map((tag) => (tag.color === null ? undefined : TAG_COLORS[tag.color]))
    .find((token) => token !== undefined);
  const tint = tintToken === undefined ? undefined : palette[tintToken];
  // On a strongly coloured card everything written on it is light.
  const strong =
    !placed.future && isStrongTagColor(tags.find((tag) => tag.color !== null)?.color ?? null);
  const ink = strong ? palette.onTagStrong : undefined;
  const faint = strong ? { color: `${palette.onTagStrong}cc` } : undefined;
  /** The card has something to say about where its recording is. */
  const awayStyle = useAnimatedStyle(() => ({
    opacity: withTiming(away ? 0.6 : 1, { duration: 220 }),
  }));
  const state =
    !live &&
    (away ||
      conflict ||
      entry.version === 0 ||
      pending ||
      entry.audioStatus === "processing" ||
      entry.audioStatus === "failed");
  /** Red while recording, green while playing, amber while paused: the lamp's colours. */
  const colorNow = live
    ? palette.record
    : play === "playing"
      ? palette.ok
      : play === "paused"
        ? palette.accent
        : undefined;
  // The mark comes and goes softly: when playback moves on, this card lets go of its
  // colour while the next one takes it up. So the colour is kept here for the length of
  // the fade after the entry itself has stopped being the one.
  const [marked, setMarked] = useState(
    colorNow === undefined ? undefined : { color: colorNow, played: play !== undefined },
  );
  if (
    colorNow !== undefined &&
    (marked?.color !== colorNow || marked.played !== (play !== undefined))
  )
    setMarked({ color: colorNow, played: play !== undefined });
  const glow = useSharedValue(colorNow === undefined ? 0 : 1);
  useEffect(() => {
    glow.set(withTiming(colorNow === undefined ? 0 : 1, { duration: MARK_FADE_MS }));
    if (colorNow !== undefined) return;
    const timer = setTimeout(() => setMarked(undefined), MARK_FADE_MS);
    return () => clearTimeout(timer);
  }, [glow, colorNow]);
  const mark = marked?.color;
  const resting = palette.border;
  const markStyle = useAnimatedStyle(() => ({
    borderColor: interpolateColor(glow.get(), [0, 1], [resting, mark ?? resting]),
  }));
  // The thick left edge is a strip laid over the card, so nothing in the card moves as
  // it comes and goes.
  const edgeStyle = useAnimatedStyle(() => ({ opacity: glow.get() }));
  return (
    <View ref={row} className="flex-1 flex-row">
      <View style={{ width: TIME_COLUMN * textScale }} className="pt-2.5">
        <Mono
          className="text-caption text-muted"
          style={mark !== undefined ? { color: mark } : undefined}
        >
          {placed.time}
        </Mono>
        {/* While the entry is in the player, how far along it is travels up the column, over
            the entry's time when the two meet. */}
        {marked?.played === true ? (
          <PlayBubble
            glow={glow}
            entryId={entry.id}
            height={height}
            knownDurationMs={durationMs}
            color={marked.color}
            grabbable={enlarged && seekable}
          />
        ) : null}
      </View>
      <AnimatedPressable
        onPress={onPress}
        onLongPress={
          onHold === undefined
            ? undefined
            : () => {
                // The entry takes hold under the finger: felt as it lifts.
                grip();
                row.current?.measureInWindow((x, y, width, rowHeight) =>
                  onHold({ x, y, width, height: rowHeight }),
                );
              }
        }
        disabled={onPress === undefined && onHold === undefined}
        accessibilityRole="button"
        className={cn(
          "flex-1 gap-1 overflow-hidden rounded-block border px-3 py-2",
          // A future note is outlined, not filled.
          placed.future ? "border-dashed border-border bg-surface" : "border-border bg-card",
        )}
        // An entry that something is happening to is marked the same way whatever it is: its
        // outline, left edge, time and name take the colour of the deck's lamp.
        style={[
          // The first tag that has a colour gives it to the whole card, so a kind of entry
          // (a daily recap, say) can be picked out while scrolling.
          tint !== undefined && !placed.future ? { backgroundColor: tint } : null,
          // In front of the list: lifted off it.
          enlarged ? { elevation: 12 } : null,
          mark !== undefined ? markStyle : null,
          // What cannot play now steps back a little; it fades, as every change does.
          awayStyle,
        ]}
      >
        {mark !== undefined ? (
          <Animated.View
            pointerEvents="none"
            className="absolute bottom-0 left-0 top-0"
            style={[{ width: 3, backgroundColor: mark }, edgeStyle]}
          />
        ) : null}
        {marked?.played === true ? (
          <PlayFill
            entryId={entry.id}
            glow={glow}
            height={height}
            knownDurationMs={durationMs}
            color={marked.color}
          />
        ) : null}
        <View className="flex-row items-baseline gap-2">
          {live || entry.title !== null ? (
            <Text
              className={cn(
                "flex-1 font-semibold",
                mark === undefined && entry.title === null ? "text-muted" : "",
              )}
              style={
                ink !== undefined
                  ? { color: ink }
                  : mark !== undefined
                    ? { color: mark }
                    : undefined
              }
              numberOfLines={1}
            >
              {live ? (
                t("record.live")
              ) : (
                <Marked
                  text={entry.title ?? t("day.untitled")}
                  find={find?.inName === true ? find.text : ""}
                />
              )}
            </Text>
          ) : (
            // No name: a small waveform of its own stands for the entry, so nothing says
            // "untitled" and nobody feels they have to name everything.
            <View
              className="h-5 flex-1 flex-row items-center gap-[3px]"
              accessibilityLabel={t("day.untitled")}
            >
              {nameless(entry.id).map((h, i) => (
                <View
                  key={i}
                  className="w-[3px] rounded-sm"
                  style={{
                    height: Math.round(h * 18),
                    backgroundColor: ink ?? mark ?? palette.muted,
                    opacity: ink === undefined && mark === undefined ? 0.55 : 1,
                  }}
                />
              ))}
            </View>
          )}
          <Mono className="text-caption text-muted" style={faint}>
            {durationMs !== undefined ? formatDuration(durationMs) : ""}
          </Mono>
        </View>
        {/* The tags, when there are any: a card without them goes straight on to its note. */}
        {tags.length > 0 || placed.recordedLater ? (
          <View
            className="flex-row items-center gap-1.5 overflow-hidden"
            style={{ height: TAG_LINE * textScale }}
          >
            {tags.map((tag) => {
              const token = tag.color === null ? undefined : TAG_COLORS[tag.color];
              return (
                <View
                  key={tag.name}
                  className="rounded-full px-2 py-px"
                  style={{
                    backgroundColor:
                      token === undefined
                        ? palette.sunken
                        : tint !== undefined
                          ? palette.card
                          : palette[token],
                  }}
                >
                  <Text
                    className="text-[11px]"
                    style={
                      tint === undefined && isStrongTagColor(tag.color)
                        ? { color: palette.onTagStrong }
                        : undefined
                    }
                  >
                    {tag.displayName}
                  </Text>
                </View>
              );
            })}
            {placed.recordedLater ? (
              <Chip bare label={t("entry.recordedLater")} color={ink} />
            ) : null}
          </View>
        ) : null}
        {/* The note, right under the name and tags: as many lines as the card has room for,
            so a longer recording shows more of it. */}
        {entry.note !== null ? (
          <Text
            className="text-caption text-muted"
            style={faint}
            numberOfLines={noteLines({
              height,
              hasTagLine: tags.length > 0 || placed.recordedLater,
              hasState: state,
              textScale,
            })}
          >
            <Marked text={noteFrom(entry.note, noteFind)} find={noteFind} />
          </Text>
        ) : null}
        {/* Where the recording is on its way to the server: in the card's bottom corner,
            out of the way of its name and tags, and in the same place on every card. */}
        {state ? (
          <View pointerEvents="none" className="absolute bottom-1.5 right-3">
            {conflict ? (
              <Chip bare tone="error" label={t("entry.conflict")} color={ink} />
            ) : away ? (
              <Chip bare label={t("entry.notOnPhone")} color={ink} />
            ) : entry.version === 0 || pending ? (
              <Chip bare tone="warn" label={t("entry.onDeviceOnly")} color={ink} />
            ) : entry.audioStatus === "processing" ? (
              <Chip bare label={t("entry.processing")} color={ink} />
            ) : (
              <Chip bare tone="error" label={t("entry.audioFailed")} color={ink} />
            )}
          </View>
        ) : null}
      </AnimatedPressable>
    </View>
  );
}

type PlayProps = {
  entryId: string;
  /** 0 to 1: how much of the mark is there, while it fades in or out. */
  glow: SharedValue<number>;
  height: number;
  knownDurationMs: number | undefined;
  color: string;
};

// How far through an entry playback is: `playProgress`, as long as `playProgressEntry`
// says the number is this entry's. It changes before the list is redrawn, so an entry that
// has just ended stays full until its mark goes. Both are read in the style worklets
// themselves, not through a helper: Reanimated only follows the shared values a style
// names directly, and one hidden in a function it calls is never seen to change.

/** The card's height right now: the row's animated height less the gap under the card. */
function useCardHeight(fallback: number): SharedValue<number> {
  const row = use(RowHeight);
  const still = useSharedValue(fallback + ROW_GAP);
  return row ?? still;
}

/**
 * Inside the card, behind its text: what has been played is tinted, from the bottom up to a
 * line that climbs the card like the now-line of a calendar (the list runs newest first, so
 * time runs upward). It is a sheet as tall as the card that slides up into view: moving it
 * is a transform on the UI thread, with no layout and no React render, which is what keeps
 * it as smooth as scrolling. It follows the card while the card changes size.
 */
function PlayFill(props: PlayProps) {
  const row = useCardHeight(props.height);
  const style = useAnimatedStyle(() => {
    const card = row.get() - ROW_GAP;
    const played = playProgressEntry.get() === props.entryId ? playProgress.get() : 1;
    return { opacity: props.glow.get(), transform: [{ translateY: (1 - played) * card }] };
  });
  return (
    <Animated.View
      pointerEvents="none"
      className="absolute bottom-0 left-0 right-0 top-0"
      style={style}
    >
      <View className="h-0.5" style={{ backgroundColor: props.color }} />
      <View className="flex-1" style={{ backgroundColor: props.color, opacity: 0.14 }} />
    </Animated.View>
  );
}

const BUBBLE = 20;
/** In front of the list, the bubble is a handle: big enough to take hold of. */
const HANDLE = 36;

/**
 * In the time column, level with the line: the elapsed time. On an entry brought to the
 * front it is the handle of the playhead, and the only thing that moves it: dragging it up
 * and down goes through the recording.
 */
function PlayBubble(props: PlayProps & { grabbable: boolean }) {
  const palette = usePalette();
  const row = useCardHeight(props.height);
  const textScale = useTextScale();
  // Whole seconds: the label is redrawn once a second, the position not at all.
  const seconds = useSyncExternalStore(subscribePlayer, () =>
    Math.floor(getPlayerSnapshot().elapsedMs / 1000),
  );
  const size = props.grabbable ? HANDLE : BUBBLE * textScale;
  const style = useAnimatedStyle(() => {
    const card = row.get() - ROW_GAP;
    // Level with the line: its middle is on it. At the top it follows the line to the very
    // end, half of it past the card's edge; at the bottom it goes no lower than the gap
    // between rows, so it never sits on the next entry's time.
    const played = playProgressEntry.get() === props.entryId ? playProgress.get() : 1;
    const rise = Math.max(-ROW_GAP, played * card - size / 2);
    return { opacity: props.glow.get(), transform: [{ translateY: -rise }] };
  });
  const drag = Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .enabled(props.grabbable)
    .onBegin(scrubStart)
    .onUpdate((e) => {
      // The card's height is the whole recording; up is forward.
      const durationMs = getPlayerSnapshot().durationMs || (props.knownDurationMs ?? 0);
      scrubBy((-e.translationY / props.height) * durationMs);
    })
    .onFinalize(() => void scrubEnd());
  return (
    <GestureDetector gesture={drag}>
      <Animated.View
        pointerEvents={props.grabbable ? "auto" : "none"}
        className="absolute bottom-0 left-0 flex-row items-center justify-center gap-0.5 rounded-control"
        style={[
          {
            width: TIME_COLUMN * textScale - 6,
            height: size,
            backgroundColor: props.color,
            elevation: props.grabbable ? 3 : 0,
          },
          style,
        ]}
      >
        {props.grabbable ? <GripVertical size={12} color={palette.card} /> : null}
        <Mono className="font-mono-medium text-[11px]" style={{ color: palette.card }}>
          {formatDuration(seconds * 1000)}
        </Mono>
      </Animated.View>
    </GestureDetector>
  );
}
