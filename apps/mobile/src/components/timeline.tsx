// The diary as one endless list: the newest entry at the top, a heading for each
// day, and a date scrubber at the right edge that names the day while the list moves and can
// be grabbed, as in a photos app.
import { itemAt, type AudioFile, type SearchQuery, type Tag, type TimelineItem } from "@repo/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  FadeInRight,
  FadeOutRight,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { EntryRow, ROW_GAP, TIME_COLUMN, type RowRect } from "~/components/entry-row";
import { RowHeight } from "~/components/row-height";
import { Mono, Text } from "~/components/ui/text";
import { useNotPlayableOffline } from "~/lib/cache";
import { cardHeightFor } from "~/lib/card-room";
import { formatDay, useElapsed } from "~/lib/dates";
import { useTextScale } from "~/lib/text-scale";
import { useRefresh } from "~/lib/use-refresh";

// Every row's height is known before it is drawn (a heading, the now-line, or a card whose
// height comes from the recording's length and what is written on it), so the list can jump anywhere at once.
const DAY_HEIGHT = 48;
const NOW_HEIGHT = 24;
/** The line under the oldest entry that says the list ends here. */
const END_HEIGHT = 72;
const GAP = ROW_GAP;
const PADDING = 8;
const THUMB = 44;
/** The scrubber appears once there is more than about a screen and a half to scroll. */
const SCRUB_FROM = 1.5;
/** How often the recording in progress is measured again. */
const LIVE_STEP_MS = 1000;
/** All its card says is that it is being recorded. */
const LIVE_CARD = { hasTagLine: false, hasNote: false } as const;

/**
 * A row whose height changes (the playing entry enlarged, the recording growing as it is
 * spoken) gets there smoothly, and the rows under it move with it.
 */
function Grow({
  height,
  hidden = false,
  steady = false,
  children,
}: {
  height: number;
  hidden?: boolean;
  /** The height is on its way all the time (a recording): move evenly, a second per step. */
  steady?: boolean;
  children: ReactNode;
}) {
  const animated = useSharedValue(height);
  useEffect(() => {
    animated.set(
      withTiming(
        height,
        steady ? { duration: LIVE_STEP_MS, easing: Easing.linear } : { duration: 220 },
      ),
    );
  }, [animated, height, steady]);
  const style = useAnimatedStyle(() => ({ height: animated.get() }));
  return (
    <RowHeight.Provider value={animated}>
      <Animated.View
        className="px-4"
        style={[style, { paddingBottom: GAP, opacity: hidden ? 0 : 1 }]}
      >
        {children}
      </Animated.View>
    </RowHeight.Provider>
  );
}

/**
 * The row of the recording in progress. It alone counts the seconds, so the rest of the
 * diary is not redrawn while someone is speaking; and it always grows toward the height it
 * will have a second from now, so the card rises evenly and is never caught standing.
 */
function LiveRow({
  since,
  children,
}: {
  since: number | undefined;
  children: (elapsedMs: number, height: number) => ReactNode;
}) {
  const elapsedMs = useElapsed(since);
  const textScale = useTextScale();
  const height = cardHeightFor(elapsedMs + LIVE_STEP_MS, { ...LIVE_CARD, textScale }) + GAP;
  return (
    <Grow height={height} steady>
      {children(elapsedMs, height - GAP)}
    </Grow>
  );
}

/**
 * The scrubber at the right edge: a thumb that travels with the list, and the date that
 * slides out of it while the list moves. Thumb and date are one handle; dragging either
 * moves through the diary, on the UI thread, so the list follows the finger directly.
 *
 * A component of its own on purpose: the gesture hands the list's animated ref to
 * `scrollTo`, which the React Compiler's ref rule objects to where the ref is made. Here the
 * ref arrives as a prop, and the timeline itself stays within the rules.
 */
function Scrubber({
  list,
  scrollY,
  max,
  track,
  label,
  active,
  onStir,
  onSettle,
}: {
  list: AnimatedRef<Animated.FlatList<TimelineItem>>;
  scrollY: SharedValue<number>;
  /** How far the list can scroll, and how far the thumb can travel. */
  max: number;
  track: number;
  /** The day to show beside the thumb, while there is one to show. */
  label: string | undefined;
  active: boolean;
  onStir: () => void;
  onSettle: () => void;
}) {
  const { t } = useTranslation();
  const dragFrom = useSharedValue(0);
  const thumbStyle = useAnimatedStyle(() => {
    const fraction = Math.min(1, Math.max(0, scrollY.get() / max));
    return { transform: [{ translateY: fraction * track }] };
  });
  const drag = Gesture.Pan()
    .minDistance(0)
    .onBegin(() => {
      dragFrom.set(Math.min(1, Math.max(0, scrollY.get() / max)) * track);
      scheduleOnRN(onStir);
    })
    .onUpdate((e) => {
      const top = Math.min(track, Math.max(0, dragFrom.get() + e.translationY));
      scrollTo(list, 0, (top / track) * max, false);
    })
    .onFinalize(() => {
      scheduleOnRN(onSettle);
    });
  return (
    <Animated.View
      className="absolute right-0 top-0"
      style={[{ height: THUMB }, thumbStyle]}
      pointerEvents="box-none"
    >
      <GestureDetector gesture={drag}>
        <View
          className="flex-row items-center"
          style={{ height: THUMB }}
          accessibilityLabel={t("timeline.scrubber")}
        >
          {label !== undefined ? (
            <Animated.View
              // It slides out from the thumb and back into it; nothing in the app just pops.
              entering={FadeInRight.duration(140)}
              exiting={FadeOutRight.duration(180)}
              className="mr-1 h-9 justify-center rounded-block border border-accent-edge bg-accent px-3"
            >
              <Text className="text-caption font-semibold text-on-accent">{label}</Text>
            </Animated.View>
          ) : null}
          <View className="w-7 items-end justify-center" style={{ height: THUMB }}>
            <View
              className={
                active ? "h-11 w-2 rounded-l-sm bg-accent" : "h-11 w-1.5 rounded-l-sm bg-border"
              }
            />
          </View>
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

/**
 * True from `stir` until a while after `settle`: the scrubber's date stays up for a moment
 * after the list comes to rest.
 */
function useLinger(ms: number): { moving: boolean; stir: () => void; settle: () => void } {
  const [moving, setMoving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    moving,
    stir: () => {
      clearTimeout(timer.current);
      setMoving(true);
    },
    settle: () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setMoving(false), ms);
    },
  };
}

export function Timeline({
  items,
  search,
  audio,
  lengths,
  tags,
  liveSince,
  playingId,
  playState,
  hiddenId,
  liveId,
  today,
  nowTime,
  onPlay,
  onHold,
  onRefresh,
}: {
  /** Newest first, as `timelineItems` gives them. */
  items: TimelineItem[];
  /** What the items were looked for by; undefined for the whole diary. */
  search: SearchQuery | undefined;
  audio: Map<string, AudioFile>;
  /** Each entry's length, from this device's recording or the server's measurement. */
  lengths: Map<string, number>;
  /** Every tag of the diary, by name. */
  tags: Map<string, Tag>;
  /** When the recording in progress began, so its card grows as it is spoken. */
  liveSince: number | undefined;
  playingId: string | undefined;
  /** Whether that entry is being played or is stopped on with PAUSE. */
  playState: "playing" | "paused" | undefined;
  /** The entry that is in front of the list right now; its row leaves its place empty. */
  hiddenId: string | undefined;
  /** The entry being recorded right now, shown in red. */
  liveId: string | undefined;
  today: string;
  nowTime: string;
  onPlay: (entryId: string) => void;
  onHold: (entryId: string, rect: RowRect) => void;
  /** Pulling the list down syncs. */
  onRefresh: () => Promise<unknown>;
}) {
  const notPlayable = useNotPlayableOffline();
  const { t, i18n } = useTranslation();
  const refreshControl = useRefresh(onRefresh);
  const textScale = useTextScale();
  const data = items;
  // The recording in progress is laid out at its smallest; its own row grows by itself
  // (`LiveRow`) and pushes the rows under it down.
  const lengthOf = (entryId: string): number | undefined =>
    entryId === liveId ? 0 : lengths.get(entryId);
  const heightOf = (item: TimelineItem | undefined): number =>
    item === undefined
      ? 0
      : item.kind === "day"
        ? DAY_HEIGHT * textScale
        : item.kind === "now"
          ? NOW_HEIGHT * textScale
          : item.placed.entry.id === liveId
            ? cardHeightFor(0, { ...LIVE_CARD, textScale }) + GAP
            : cardHeightFor(lengthOf(item.placed.entry.id) ?? 0, {
                hasTagLine:
                  item.placed.recordedLater ||
                  item.placed.entry.tags.some((name) => tags.has(name)),
                hasNote: item.placed.entry.note !== null,
                textScale,
              }) + GAP;
  const offsets: number[] = [];
  let total = 0;
  for (const item of data) {
    offsets.push(total);
    total += heightOf(item);
  }
  total += END_HEIGHT + PADDING;

  const list = useAnimatedRef<Animated.FlatList<TimelineItem>>();
  const [viewport, setViewport] = useState(0);
  const [scrubDate, setScrubDate] = useState<string | undefined>();
  const { moving, stir, settle } = useLinger(900);
  const scrollY = useSharedValue(0);
  const max = Math.max(1, total - viewport);
  const track = Math.max(1, viewport - THUMB);
  const scrubbable = viewport > 0 && total > viewport * SCRUB_FROM;

  const dayLabel = (date: string): string =>
    date === today ? t("day.today") : formatDay(date, today, i18n.language);

  /** Names the day in the middle of the screen. Called from the scroll worklet, not every frame. */
  const nameDayAt = (y: number): void => {
    const item = data[itemAt(offsets, y + viewport / 2)];
    setScrubDate(item?.date);
  };

  // The list follows the player: an entry that starts playing is brought into view. Only
  // then: the list changing under a playing entry (a sync, a new recording) must not pull
  // the reader back to it.
  const indexOfPlaying = useRef(-1);
  useEffect(() => {
    indexOfPlaying.current =
      playingId === undefined ? -1 : data.findIndex((i) => i.key === playingId);
  });
  useEffect(() => {
    if (playingId === undefined || indexOfPlaying.current < 0) return;
    list.current?.scrollToIndex({
      index: indexOfPlaying.current,
      viewPosition: 0.4,
      animated: true,
    });
  }, [list, playingId]);

  // Something else is looked for: from the top again, faded in. Back in the whole diary: where
  // it was left, or at the top when a recording closed the search and stands there.
  const view = search === undefined ? "" : JSON.stringify({ ...search, text: search.text.trim() });
  const shownView = useRef(view);
  const diaryAt = useRef(0);
  const fade = useSharedValue(1);
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.get() }));
  useEffect(() => {
    if (shownView.current === view) return;
    if (shownView.current === "") diaryAt.current = scrollY.get();
    shownView.current = view;
    list.current?.scrollToOffset({
      offset: view === "" && liveId === undefined ? diaryAt.current : 0,
      animated: false,
    });
    fade.set(0.25);
    fade.set(withTiming(1, { duration: 220 }));
  }, [view, liveId, list, scrollY, fade]);

  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
  });
  useAnimatedReaction(
    () => Math.floor(scrollY.get() / 24),
    (bucket, previous) => {
      if (bucket !== previous) scheduleOnRN(nameDayAt, scrollY.get());
    },
  );
  return (
    <View
      className="flex-1"
      onLayout={(e: LayoutChangeEvent) => setViewport(e.nativeEvent.layout.height)}
    >
      <Animated.FlatList
        ref={list}
        data={data}
        keyExtractor={(item) => item.key}
        getItemLayout={(_data, index) => ({
          length: heightOf(data[index]),
          offset: offsets[index] ?? 0,
          index,
        })}
        style={fadeStyle}
        contentContainerStyle={{ paddingBottom: PADDING }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListFooterComponent={
          <View className="items-center justify-center px-8" style={{ height: END_HEIGHT }}>
            {/* What was found is not where the diary begins. */}
            {search === undefined ? (
              <Text className="text-center text-caption text-muted">{t("timeline.end")}</Text>
            ) : null}
          </View>
        }
        showsVerticalScrollIndicator={false}
        // An entry is in front: the list behind it stays where it is, also under the
        // finger that is still holding the entry.
        scrollEnabled={hiddenId === undefined}
        refreshControl={refreshControl}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onScrollBeginDrag={stir}
        onScrollEndDrag={settle}
        onMomentumScrollEnd={settle}
        renderItem={({ item }) =>
          item.kind === "day" ? (
            <View className="flex-row items-end gap-3 px-4 pb-2" style={{ height: heightOf(item) }}>
              {/* The day, large, as the list's landmark. Today is called so, with its date beside it. */}
              <Text className="font-bold text-title">{dayLabel(item.date)}</Text>
              {item.date === today ? (
                <Mono className="pb-0.5 text-caption text-muted">
                  {formatDay(item.date, today, i18n.language)}
                </Mono>
              ) : null}
            </View>
          ) : item.kind === "now" ? (
            <View className="flex-row items-center px-4" style={{ height: heightOf(item) }}>
              <Mono
                className="font-mono-medium text-caption text-accent"
                style={{ width: TIME_COLUMN * textScale }}
              >
                {nowTime}
              </Mono>
              <View className="h-0.5 flex-1 bg-accent" />
            </View>
          ) : item.placed.entry.id === liveId ? (
            // The entry being recorded does not exist yet: it cannot be played or held.
            <LiveRow since={liveSince}>
              {(elapsedMs, height) => (
                <EntryRow
                  placed={item.placed}
                  height={height}
                  durationMs={elapsedMs}
                  pending={false}
                  conflict={false}
                  tags={[]}
                  play={undefined}
                  live
                />
              )}
            </LiveRow>
          ) : (
            <Grow height={heightOf(item)} hidden={item.placed.entry.id === hiddenId}>
              <EntryRow
                placed={item.placed}
                height={heightOf(item) - GAP}
                durationMs={lengthOf(item.placed.entry.id)}
                pending={audio.get(item.placed.entry.id)?.state === "pending"}
                conflict={audio.get(item.placed.entry.id)?.state === "conflict"}
                tags={item.placed.entry.tags.flatMap((name) => tags.get(name) ?? [])}
                find={search}
                play={item.placed.entry.id === playingId ? playState : undefined}
                away={notPlayable(item.placed.entry.id)}
                onPress={() => onPlay(item.placed.entry.id)}
                onHold={(rect: RowRect) => onHold(item.placed.entry.id, rect)}
              />
            </Grow>
          )
        }
      />

      {scrubbable ? (
        <Scrubber
          list={list}
          scrollY={scrollY}
          max={max}
          track={track}
          label={moving && scrubDate !== undefined ? dayLabel(scrubDate) : undefined}
          active={moving}
          onStir={stir}
          onSettle={settle}
        />
      ) : null}
    </View>
  );
}
