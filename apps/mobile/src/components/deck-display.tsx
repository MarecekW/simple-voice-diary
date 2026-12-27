import { STRIP_CELLS } from "@repo/core";
import { Rewind } from "lucide-react-native";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Dimensions, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { DISPLAY_HEIGHT, DISPLAY_TEXT } from "~/components/deck-parts";
import { Mono } from "~/components/ui/text";
import { ONLY_BY_HOLD } from "~/lib/hold";
import { getPlayerHead, getPlayerSnapshot, subscribePlayer } from "~/lib/player";
import { getStrip, stripBegin, stripDrag, stripEnd, subscribeStrip } from "~/lib/strip-controller";
import { usePalette } from "~/lib/theme";

/** The progress bar in the display is a row of segments, like a level meter. */
const SEGMENTS = Array.from({ length: 32 }, (_, i) => i);
const FIRST_RATE = STRIP_CELLS.findIndex((cell) => cell.kind === "rate");

/** `mm:ss.cc`: the hundredths make the counter look alive, as on a tape deck. */
const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 10));
  const s = Math.floor(total / 100);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${two(Math.floor(s / 60))}:${two(s % 60)}.${two(total % 100)}`;
};

/** The display spans the screen less its margins (`mx-4`); so do its keys. */
const stripWidth = (): number => Dimensions.get("window").width - 32;
/** The row of keys stands this far above the display, and is this tall. */
const STRIP_GAP = 14;
const STRIP_HEIGHT = 56;
/**
 * The finger is on the keys once it is above the middle of the gap between the display
 * and them. `y` is measured from the display's top edge, so up is negative.
 */
const onStripKeys = (y: number): boolean => y < -STRIP_GAP / 2;
const stripGesture = Gesture.Pan()
  .runOnJS(true)
  .activateAfterLongPress(220)
  .minDistance(ONLY_BY_HOLD)
  .onStart(stripBegin)
  .onUpdate((e) => stripDrag(e.x, stripWidth(), onStripKeys(e.y)))
  .onFinalize(stripEnd);

/**
 * The display window. Held, it lifts a little, as a held entry does, and a row of keys
 * rises above it: rewind steps to the left, speeds to the right. A key is chosen by sliding
 * the finger up onto it (the rules are `strip.ts` in packages/core). Nothing in the deck
 * changes size.
 */
export function DeckDisplay({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const palette = usePalette();
  const window = useWindowDimensions();
  const strip = useSyncExternalStore(subscribeStrip, getStrip);
  const active = strip.held;
  const chosen = strip.held ? strip.at.cell : -1;
  // A rewind step lights only when there is something to go back in.
  const playing = useSyncExternalStore(subscribePlayer, () => getPlayerHead().status !== "idle");
  const rewound = strip.held && playing ? strip.at.rewound : [];
  const raised = useSharedValue(0);
  useEffect(() => {
    raised.set(withSpring(active ? 1 : 0, { damping: 20, stiffness: 260, mass: 0.7 }));
  }, [raised, active]);
  const displayStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + 0.02 * raised.get() }],
  }));
  const frontStyle = useAnimatedStyle(() => ({ zIndex: raised.get() > 0.01 ? 1 : 0 }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: raised.get() }));
  const controlsStyle = useAnimatedStyle(() => ({
    opacity: raised.get(),
    transform: [{ translateY: (1 - raised.get()) * 12 }],
  }));
  return (
    // Above the keys only while it is held, so the darkened screen lies over them too. At
    // rest it is an ordinary part of the deck, and the recording panel covers it.
    <Animated.View style={frontStyle}>
      {/* The rest of the screen darkens, as behind a held entry: only the display and its
          controls are in focus. It reaches a screen's height above and below the display. */}
      <Animated.View
        pointerEvents="none"
        className="absolute"
        style={[
          {
            top: -window.height,
            bottom: -window.height,
            left: 0,
            right: 0,
            backgroundColor: palette.scrim,
          },
          dimStyle,
        ]}
      />
      {/* Always mounted and only faded in, never an entering or exiting view: such views,
          added inside a GestureDetector's view while the app unmounts their parent, make
          Fabric fail ("the specified child already has a parent"). */}
      <Animated.View
        pointerEvents="none"
        className="absolute left-4 right-4"
        style={[{ bottom: DISPLAY_HEIGHT + STRIP_GAP }, controlsStyle]}
      >
        {
          // One key per control, in a row as wide as the display.
          <View
            className="flex-row overflow-hidden rounded-card border border-border bg-card"
            style={{ height: STRIP_HEIGHT, elevation: 10 }}
          >
            {STRIP_CELLS.map((cell, i) => {
              const on = i === chosen;
              // A rewind step stays lit once taken: playback has gone back that far.
              const passed = rewound.includes(i);
              return (
                <View
                  key={i}
                  className="flex-1 items-center justify-center gap-0.5"
                  style={{
                    // A wider line parts the rewind steps from the speeds.
                    borderLeftWidth: i === 0 ? 0 : cell.kind === "rate" && i === FIRST_RATE ? 3 : 1,
                    borderColor: palette.border,
                    backgroundColor: passed
                      ? palette.infoSoft
                      : on && cell.kind === "rate"
                        ? palette.accent
                        : "transparent",
                  }}
                >
                  {cell.kind === "rewind" ? (
                    <Rewind size={13} color={passed ? palette.info : palette.muted} />
                  ) : null}
                  <Mono
                    className="font-mono-medium text-[11px]"
                    style={{
                      color: passed
                        ? palette.info
                        : on && cell.kind === "rate"
                          ? palette.onAccent
                          : palette.ink,
                    }}
                  >
                    {cell.kind === "rewind"
                      ? t("deck.seconds", { seconds: cell.seconds })
                      : t("deck.rate", { rate: cell.rate })}
                  </Mono>
                </View>
              );
            })}
          </View>
        }
      </Animated.View>
      <GestureDetector gesture={stripGesture}>
        <Animated.View
          className="mx-4 mt-2 justify-center gap-1 rounded-block border border-border bg-sunken px-3"
          style={[{ height: DISPLAY_HEIGHT }, displayStyle]}
          accessibilityHint={t("deck.stripHint")}
        >
          {children}
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

/** The display's counter while playing. It alone follows the player's twenty reports a second. */
export function PlayCounter() {
  const elapsedMs = useSyncExternalStore(subscribePlayer, () => getPlayerSnapshot().elapsedMs);
  return (
    <Mono {...DISPLAY_TEXT} className="font-mono-medium text-title">
      {clock(elapsedMs)}
    </Mono>
  );
}

/** The display's progress bar: a row of segments, lit up to where playback is. */
export function PlaySegments({ color }: { color: string }) {
  const palette = usePalette();
  // A whole number of segments: this is redrawn when another one lights, not on every report.
  const lit = useSyncExternalStore(subscribePlayer, () => {
    const { elapsedMs, durationMs } = getPlayerSnapshot();
    return durationMs > 0 ? Math.round((elapsedMs / durationMs) * SEGMENTS.length) : 0;
  });
  return (
    <View className="h-2 flex-1 flex-row gap-0.5">
      {SEGMENTS.map((i) => (
        <View
          key={i}
          className="flex-1 rounded-sm"
          style={{ backgroundColor: i < lit ? color : palette.border }}
        />
      ))}
    </View>
  );
}
