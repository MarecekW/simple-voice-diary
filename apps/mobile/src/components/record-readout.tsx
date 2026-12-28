import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { Lamp, HifiBadge } from "~/components/deck-parts";
import { Mono } from "~/components/ui/text";
import { level } from "~/lib/recorder";
import { usePalette } from "~/lib/theme";

const BARS = 40;
const QUIET = 0.08;
const QUIET_LEVELS = Array<number>(BARS).fill(QUIET);
const BAR_INDEXES = Array.from({ length: BARS }, (_, i) => i);
/** How often the microphone's level is read. */
const METER_MS = 50;

/**
 * The counter and the level meter of a recording. Both are drawn on the UI thread: the
 * counter is worked out there on every frame, and the bars follow one shared list of
 * levels. React draws this once per recording, so nothing the rest of the app is doing
 * (the list, a sync) can make them stutter. Only reading the microphone's level is left
 * to JavaScript, twenty times a second.
 */
export function RecordReadout({
  liveSince,
  lamp,
}: {
  liveSince: number | undefined;
  lamp: { color: string; word: string };
}) {
  const palette = usePalette();
  /** When the microphone came on; 0 while there is nothing to time. */
  const since = useSharedValue(0);
  const levels = useSharedValue<number[]>(QUIET_LEVELS);
  const elapsed = useSharedValue(0);
  useEffect(() => {
    let heard = QUIET_LEVELS;
    levels.set(heard);
    since.set(liveSince ?? 0);
    if (liveSince === undefined) {
      elapsed.set(0);
      return;
    }
    const timer = setInterval(() => {
      heard = [...heard.slice(1), Math.max(QUIET, level())];
      levels.set(heard);
    }, METER_MS);
    return () => clearInterval(timer);
  }, [liveSince, since, levels, elapsed]);
  useFrameCallback(() => {
    const from = since.get();
    if (from > 0) elapsed.set(Date.now() - from);
  });
  const color = liveSince !== undefined ? palette.record : palette.muted;
  return (
    <>
      <View className="flex-row items-center justify-between">
        <Lamp color={lamp.color} word={lamp.word} />
        <HifiBadge />
        <View
          className="flex-row"
          accessible
          accessibilityLabel={lamp.word}
          importantForAccessibility="no-hide-descendants"
        >
          {COUNTER_PLACES.map((place, i) =>
            place.kind === "mark" ? (
              <Mono key={i} className="font-mono-medium" style={COUNTER_FACE}>
                {place.mark}
              </Mono>
            ) : (
              <CounterWheel key={i} place={place} elapsed={elapsed} />
            ),
          )}
        </View>
      </View>
      <View className="mt-2 h-20 flex-row items-center gap-0.5 overflow-hidden rounded-block border border-border bg-sunken px-2">
        {BAR_INDEXES.map((i) => (
          <MeterBar key={i} index={i} levels={levels} color={color} />
        ))}
      </View>
    </>
  );
}

/**
 * The recording counter, `mm:ss.cc`, with a third minute place for recordings past 100
 * minutes. Each digit is a wheel: a column of digits moved under a window. A transform makes
 * no new text, so the counter can change on every frame; a text rewritten that often by
 * Reanimated keeps every earlier version of itself alive on Android until the app crashes.
 */
type CounterPlace =
  { kind: "digit"; ms: number; base: number; blankZero?: boolean } | { kind: "mark"; mark: string };
const COUNTER_PLACES: CounterPlace[] = [
  { kind: "digit", ms: 6_000_000, base: 10, blankZero: true },
  { kind: "digit", ms: 600_000, base: 10 },
  { kind: "digit", ms: 60_000, base: 10 },
  { kind: "mark", mark: ":" },
  { kind: "digit", ms: 10_000, base: 6 },
  { kind: "digit", ms: 1000, base: 10 },
  { kind: "mark", mark: "." },
  { kind: "digit", ms: 100, base: 10 },
  { kind: "digit", ms: 10, base: 10 },
];
/** One line of the counter; the wheel's window is exactly this tall, so a digit sits in it. */
const COUNTER_LINE = 34;
const COUNTER_FACE = { fontSize: 28, lineHeight: COUNTER_LINE, includeFontPadding: false };
const DIGITS = Array.from({ length: 10 }, (_, i) => String(i));
/** Under 100 minutes the first place is empty, not a zero; the counter keeps its width. */
const DIGITS_BLANK_ZERO = [" ", ...DIGITS.slice(1)];

function CounterWheel({
  place,
  elapsed,
}: {
  place: Extract<CounterPlace, { kind: "digit" }>;
  elapsed: SharedValue<number>;
}) {
  const { ms, base } = place;
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: -(Math.floor(elapsed.get() / ms) % base) * COUNTER_LINE }],
  }));
  return (
    <View style={{ height: COUNTER_LINE, overflow: "hidden" }}>
      <Animated.View style={style}>
        {(place.blankZero === true ? DIGITS_BLANK_ZERO : DIGITS).map((digit) => (
          <Mono key={digit} className="font-mono-medium" style={COUNTER_FACE}>
            {digit}
          </Mono>
        ))}
      </Animated.View>
    </View>
  );
}

/** One bar of the meter. Scaled, not resized: a transform costs no layout. */
function MeterBar({
  index,
  levels,
  color,
}: {
  index: number;
  levels: SharedValue<number[]>;
  color: string;
}) {
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleY: Math.max(0.06, levels.get()[index] ?? QUIET) }],
  }));
  return (
    <Animated.View
      className="h-full flex-1 rounded-sm"
      style={[{ backgroundColor: color }, style]}
    />
  );
}
