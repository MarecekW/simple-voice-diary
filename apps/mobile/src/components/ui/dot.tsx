import { useEffect } from "react";
import type { ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { usePalette } from "~/lib/theme";

/**
 * A small accent dot laid over the corner of a key: something behind it wants attention.
 * It sits over the key, so it moves nothing, and fades in and out.
 */
export function Dot({ on, style }: { on: boolean; style?: ViewStyle }) {
  const palette = usePalette();
  const opacity = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    opacity.set(withTiming(on ? 1 : 0, { duration: 220 }));
  }, [on, opacity]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: palette.accent,
        },
        style,
        fade,
      ]}
    />
  );
}
