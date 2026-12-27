import { useEffect, useRef, type ReactNode } from "react";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";

export const FOLD_MS = 220;
/** At rest and open: as tall as what is in it, which may itself change (a fold in a fold). */
const AUTO = -1;

/**
 * Runs on the UI thread, where the height read is the one drawn: React's thread sees an older one,
 * and of two quick taps the second would be judged by it and could leave the fold as it was.
 */
function slide(height: SharedValue<number>, open: boolean, full: number): void {
  "worklet";
  if (open) {
    if (height.get() === AUTO || full === 0) return;
    height.set(
      withTiming(full, { duration: FOLD_MS }, (finished) => {
        if (finished === true) height.set(AUTO);
      }),
    );
  } else if (height.get() !== 0) {
    if (height.get() === AUTO) height.set(full);
    height.set(withTiming(0, { duration: FOLD_MS }));
  }
}

/** Slides open to the height of what is in it, whatever the size of the letters, and shut again. */
export function Fold({
  open,
  still = false,
  drawn,
  children,
}: {
  open: boolean;
  /** Open from the start, without sliding there. */
  still?: boolean;
  /** Told how tall it is drawn as it slides; at rest and open it keeps the full height. */
  drawn?: SharedValue<number>;
  children: ReactNode;
}) {
  const height = useSharedValue(open && still ? AUTO : 0);
  const full = useRef(0);
  const wanted = useRef(open);
  useEffect(() => {
    wanted.current = open;
    scheduleOnUI(slide, height, open, full.current);
  }, [open, height]);
  useAnimatedReaction(
    () => height.get(),
    (now) => {
      if (now !== AUTO) drawn?.set(now);
    },
  );
  const style = useAnimatedStyle(() => ({ height: height.get() === AUTO ? "auto" : height.get() }));
  // While the height is a number the content lies free of it, or it would be measured as low as
  // the fold still is.
  const content = useAnimatedStyle(() => ({
    position: height.get() === AUTO ? "relative" : "absolute",
  }));
  return (
    <Animated.View
      className="overflow-hidden"
      style={style}
      pointerEvents={open ? "auto" : "none"}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
    >
      <Animated.View
        className="left-0 right-0 top-0"
        style={content}
        onLayout={(e) => {
          const now = e.nativeEvent.layout.height;
          // The parts of a point a layout wavers by are not a new height to slide to.
          if (Math.abs(now - full.current) < 1) return;
          full.current = now;
          if (wanted.current) scheduleOnUI(slide, height, true, now);
        }}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}
