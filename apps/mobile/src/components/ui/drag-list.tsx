// A short list whose rows change places: a row held is lifted and follows the finger, the others
// make room, and it slides into its place when let go. Near an edge the page scrolls along.
import { moved, placeOf } from "@repo/core";
import { useLayoutEffect, useState, type ReactNode } from "react";
import type { ScrollView } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  measure,
  scrollTo,
  useAnimatedReaction,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { grip, tick } from "~/lib/haptics";
import { ONLY_BY_HOLD } from "~/lib/hold";
import { usePalette } from "~/lib/theme";

const HOLD_MS = 250;
const SLIDE_MS = 180;
/** How near an edge of the page a finger scrolls it, and how far with each frame. */
const EDGE = 72;
const SCROLL_STEP = 7;
const NONE = -1;

export type PageScroll = { ref: AnimatedRef<ScrollView>; y: SharedValue<number> };

export function useDragList({
  keys,
  open,
  scroll,
  onLift,
  onOrder,
}: {
  keys: readonly string[];
  /** The row whose fold is open; it is shut as a row is lifted. */
  open: string | undefined;
  scroll: PageScroll;
  onLift: () => void;
  onOrder: (keys: string[]) => void;
}) {
  const [lifted, setLifted] = useState<
    { key: string; keys: readonly string[]; open: string | undefined } | undefined
  >();
  /**
   * Goes into the rows' keys, so that a drop draws them anew. A new order and the end of the
   * shifts reach the screen on different ways, frames apart; rows that were never shifted have
   * nothing to end.
   */
  const [turn, setTurn] = useState(0);
  const liftedIn = useSharedValue(NONE);
  /** A row's height with its fold shut; all have the same. */
  const height = useSharedValue(0);
  const from = useSharedValue(NONE);
  const to = useSharedValue(NONE);
  const settling = useSharedValue(false);
  const finger = useSharedValue(0);
  const fingerY = useSharedValue(0);
  const scrolledAt = useSharedValue(0);
  /** How tall the open fold is drawn now, and was at the lift if it is above the lifted row. */
  const fold = useSharedValue(0);
  const foldAbove = useSharedValue(0);

  const count = keys.length;
  useAnimatedReaction(
    () =>
      from.get() === NONE || settling.get()
        ? to.get()
        : placeOf(
            new Array<number>(count).fill(height.get()),
            from.get(),
            finger.get() + scroll.y.get() - scrolledAt.get() + foldAbove.get(),
          ),
    (place) => {
      if (place === to.get()) return;
      to.set(place);
      scheduleOnRN(tick);
    },
  );
  const frame = useFrameCallback(() => {
    if (from.get() === NONE || settling.get()) return;
    const page = measure(scroll.ref);
    if (page === null) return;
    const up = fingerY.get() < page.pageY + EDGE && to.get() > 0;
    const down = fingerY.get() > page.pageY + page.height - EDGE && to.get() < count - 1;
    if (up || down)
      scrollTo(
        scroll.ref,
        0,
        Math.max(0, scroll.y.get() + (up ? -SCROLL_STEP : SCROLL_STEP)),
        false,
      );
  }, false);

  const lift = (key: string): void => {
    grip();
    setLifted({ key, keys, open });
    onLift();
    frame.setActive(true);
  };
  const drop = (at: number, place: number): void => {
    if (lifted !== undefined && at !== place) {
      setTurn(turn + 1);
      onOrder(moved(lifted.keys, at, place));
    }
    setLifted(undefined);
  };
  const order = keys.join("\n");
  // What the places were counted in has changed under the finger: a tag came or went.
  const stale = lifted !== undefined && lifted.keys.join("\n") !== order;
  if (stale) {
    setLifted(undefined);
    setTurn(turn + 1);
  }
  const isLifted = lifted !== undefined && !stale;
  useLayoutEffect(() => {
    if (isLifted) return;
    frame.setActive(false);
    from.set(NONE);
    to.set(NONE);
    finger.set(0);
    settling.set(false);
  }, [isLifted, frame, from, to, finger, settling]);

  const gestureFor = (key: string, index: number) => {
    const isBelowOpen = open !== undefined && keys.indexOf(open) < index;
    return Gesture.Pan()
      .activateAfterLongPress(HOLD_MS)
      .minDistance(ONLY_BY_HOLD)
      .enabled(count > 1 && (lifted === undefined || lifted.key === key))
      .onStart((e) => {
        foldAbove.set(isBelowOpen ? fold.get() : 0);
        scrolledAt.set(scroll.y.get());
        finger.set(0);
        fingerY.set(e.absoluteY);
        to.set(index);
        liftedIn.set(turn);
        from.set(index);
        scheduleOnRN(lift, key);
      })
      .onUpdate((e) => {
        finger.set(e.translationY);
        fingerY.set(e.absoluteY);
      })
      .onFinalize(() => {
        if (from.get() !== index || settling.get()) return;
        settling.set(true);
        const place = to.get();
        const rest =
          (place - index) * height.get() - (scroll.y.get() - scrolledAt.get()) - foldAbove.get();
        finger.set(
          withTiming(rest, { duration: SLIDE_MS }, () => scheduleOnRN(drop, index, place)),
        );
      });
  };

  return {
    lifted: lifted?.key,
    turn,
    gestureFor,
    height,
    /** The fold to tell its height: the open one, and while a row is lifted the one it shut. */
    foldOf: (key: string) =>
      (lifted === undefined ? open : lifted.open) === key ? fold : undefined,
    values: { liftedIn, from, to, finger, height, fold, foldAbove, scrolledAt, scrollY: scroll.y },
  };
}

type List = ReturnType<typeof useDragList>;

/** Around a row and outside whatever folds it, which would cut a lifted row off. */
export function DragRow({
  list,
  index,
  isLifted,
  children,
}: {
  list: List;
  index: number;
  isLifted: boolean;
  children: ReactNode;
}) {
  const palette = usePalette();
  const { turn } = list;
  const { liftedIn, from, to, finger, height, fold, foldAbove, scrolledAt, scrollY } = list.values;
  const style = useAnimatedStyle(() => {
    const at = from.get();
    if (at === NONE || liftedIn.get() !== turn) return { transform: [{ translateY: 0 }] };
    if (at === index) {
      // The fold above shuts meanwhile and draws the row up with it: it stays under the finger.
      const drawnUp = foldAbove.get() === 0 ? 0 : foldAbove.get() - fold.get();
      return {
        transform: [{ translateY: finger.get() + scrollY.get() - scrolledAt.get() + drawnUp }],
      };
    }
    const place = to.get();
    const makesRoom = at < index && index <= place ? -1 : place <= index && index < at ? 1 : 0;
    return {
      transform: [{ translateY: withTiming(makesRoom * height.get(), { duration: SLIDE_MS }) }],
    };
  });
  return (
    <Animated.View
      style={[
        style,
        isLifted ? { zIndex: 1, elevation: 6, backgroundColor: palette.card } : undefined,
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** The part of a row that is held. */
export function DragHold({
  list,
  rowKey,
  index,
  children,
}: {
  list: List;
  rowKey: string;
  index: number;
  children: ReactNode;
}) {
  return (
    <GestureDetector gesture={list.gestureFor(rowKey, index)}>
      <Animated.View onLayout={(e) => list.height.set(e.nativeEvent.layout.height)}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}
