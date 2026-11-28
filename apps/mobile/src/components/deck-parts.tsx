// What the deck's pieces share: the keys' sizes, the legend under a key, the display's lamp.
import { Mono } from "~/components/ui/text";
import { View } from "react-native";

export const KEY = { width: 52, height: 44 };
export const REC = { width: 64, height: 44 };
export const KEYS_HEIGHT = 76;
export const KEYS_TOP = 10;
export const DISPLAY_HEIGHT = 88;
/** How far REC's bottom edge is from the bottom of the deck. The key never moves. */
export const REC_BOTTOM = KEYS_HEIGHT - KEYS_TOP - REC.height;

export function Legend({ children }: { children: string }) {
  return <Mono className="text-[9px] font-mono-medium uppercase text-muted">{children}</Mono>;
}

/** The display's lamp and word: one fixed slot; only the colour and the word change. */
export function Lamp({ color, word }: { color: string; word: string }) {
  return (
    <View className="w-[72px] flex-row items-center gap-2">
      <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
      <Mono className="font-mono-medium text-caption uppercase" numberOfLines={1}>
        {word}
      </Mono>
    </View>
  );
}
