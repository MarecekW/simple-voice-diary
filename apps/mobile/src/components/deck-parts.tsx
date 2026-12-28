// What the deck's pieces share: the keys' sizes, the legend under a key, the display's lamp.
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useDerivedValue, withTiming } from "react-native-reanimated";

import { Mono } from "~/components/ui/text";
import { useRecordQuality } from "~/lib/record-quality";

export const KEY = { width: 52, height: 44 };
export const REC = { width: 64, height: 44 };
export const KEYS_HEIGHT = 76;
export const KEYS_TOP = 10;
export const DISPLAY_HEIGHT = 88;
/**
 * For every text in the display window and under the keys: their places have a fixed size, so
 * text enlarged by the system's setting would be cut off.
 */
export const DISPLAY_TEXT = { allowFontScaling: false } as const;
/** How far REC's bottom edge is from the bottom of the deck. The key never moves. */
export const REC_BOTTOM = KEYS_HEIGHT - KEYS_TOP - REC.height;

export function Legend({ children }: { children: string }) {
  return (
    <Mono {...DISPLAY_TEXT} className="text-[9px] font-mono-medium uppercase text-muted">
      {children}
    </Mono>
  );
}

/** The badge and the gap after it. */
const BADGE = 40;
const BADGE_ROOM = BADGE + 8;

/**
 * HI-FI, while the Hi-Fi quality is on: a plate with the letters cut out of it, as on the face
 * of a stereo. It says what records now, or what will. Off, it takes no room.
 */
export function HifiBadge() {
  const { t } = useTranslation();
  const on = useRecordQuality() === "hifi";
  const shown = useDerivedValue(() => withTiming(on ? 1 : 0, { duration: 200 }), [on]);
  const style = useAnimatedStyle(() => ({
    opacity: shown.get(),
    width: shown.get() * BADGE_ROOM,
  }));
  return (
    <Animated.View
      className="overflow-hidden"
      style={style}
      accessibilityElementsHidden={!on}
      importantForAccessibility={on ? "auto" : "no-hide-descendants"}
    >
      <View className="h-4 items-center justify-center rounded-sm bg-ink" style={{ width: BADGE }}>
        <Mono
          {...DISPLAY_TEXT}
          className="font-mono-medium text-[10px] uppercase text-card"
          style={{ letterSpacing: 0.8, lineHeight: 14 }}
          numberOfLines={1}
        >
          {t("deck.hifi")}
        </Mono>
      </View>
    </Animated.View>
  );
}

/** The display's lamp and word: one fixed slot; only the colour and the word change. */
export function Lamp({ color, word }: { color: string; word: string }) {
  return (
    <View className="w-[72px] flex-row items-center gap-2">
      <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
      <Mono {...DISPLAY_TEXT} className="font-mono-medium text-caption uppercase" numberOfLines={1}>
        {word}
      </Mono>
    </View>
  );
}
