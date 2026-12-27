import { useEffect, useRef, type ReactNode } from "react";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";

export const FOLD_MS = 220;
/** At rest and open: as tall as what is in it, which may itself change (a fold in a fold). */
const AUTO = -1;

/** Slides open to the height of what is in it, whatever the size of the letters, and shut again. */
export function Fold({
  open,
  still = false,
  children,
}: {
  open: boolean;
  /** Open from the start, without sliding there. */
  still?: boolean;
  children: ReactNode;
}) {
  const height = useSharedValue(open && still ? AUTO : 0);
  const full = useRef(0);
  const wanted = useRef(open);
  const slide = (): void => {
    if (wanted.current) {
      if (height.get() === AUTO || full.current === 0) return;
      height.set(
        withTiming(full.current, { duration: FOLD_MS }, (finished) => {
          if (finished === true) height.set(AUTO);
        }),
      );
    } else if (height.get() !== 0) {
      const from = height.get() === AUTO ? full.current : height.get();
      height.set(
        withSequence(withTiming(from, { duration: 0 }), withTiming(0, { duration: FOLD_MS })),
      );
    }
  };
  const slideNow = useRef(slide);
  useEffect(() => {
    slideNow.current = slide;
  });
  useEffect(() => {
    wanted.current = open;
    slideNow.current();
  }, [open]);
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
          const first = full.current === 0;
          full.current = e.nativeEvent.layout.height;
          if (first) slideNow.current();
        }}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}
