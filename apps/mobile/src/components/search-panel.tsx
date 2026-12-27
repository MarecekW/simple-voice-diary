// What the diary's bar opens under itself while something is looked for: the tags, where the
// text is looked for, and how much was found.
import {
  formatDuration,
  tagCounts,
  toggleField,
  toggleTag,
  type Entry,
  type SearchQuery,
  type Tag,
} from "@repo/core";
import { Square, SquareCheck } from "lucide-react-native";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { TAG_COLORS } from "~/components/entry-row";
import { Mono, Text } from "~/components/ui/text";
import { cn } from "~/lib/cn";
import { tick } from "~/lib/haptics";
import { usePalette } from "~/lib/theme";

const OPEN_MS = 220;
const CHANGE_MS = 160;

/** One tag to look for, with how many entries asking for it as well would leave. */
function TagKey({
  tag,
  on,
  count,
  onPress,
}: {
  tag: Tag;
  on: boolean;
  count: number;
  onPress: () => void;
}) {
  const palette = usePalette();
  const token = tag.color === null ? undefined : TAG_COLORS[tag.color];
  // It would leave nothing: there, in its place, but not to be pressed.
  const off = count === 0 && !on;
  const face = useAnimatedStyle(() => ({
    backgroundColor: withTiming(on ? palette.ink : palette.card, { duration: CHANGE_MS }),
    borderColor: withTiming(on ? palette.ink : palette.border, { duration: CHANGE_MS }),
    opacity: withTiming(off ? 0.38 : 1, { duration: CHANGE_MS }),
  }));
  const ink = { color: on ? palette.surface : palette.ink };
  return (
    <Pressable
      disabled={off}
      onPress={() => {
        tick();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled: off }}
    >
      <Animated.View
        className="min-h-9 flex-row items-center gap-1.5 rounded-full border px-3"
        style={face}
      >
        {token !== undefined ? (
          <View className="h-2 w-2 rounded-full" style={{ backgroundColor: palette[token] }} />
        ) : null}
        <Text className="text-caption font-medium" style={ink}>
          {tag.displayName}
        </Text>
        <Mono className="text-caption" style={[ink, { opacity: 0.7 }]}>
          {count}
        </Mono>
      </Animated.View>
    </Pressable>
  );
}

/** One place the text is looked for, ticked or not. */
function Place({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const palette = usePalette();
  const Icon = on ? SquareCheck : Square;
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      className="min-h-9 flex-row items-center gap-1.5 px-1.5"
    >
      <Icon size={16} color={on ? palette.accent : palette.muted} />
      <Text className={cn("text-caption", on ? "" : "text-muted")}>{label}</Text>
    </Pressable>
  );
}

export function SearchPanel({
  open,
  query,
  tags,
  found,
  count,
  lengthMs,
  onChange,
}: {
  open: boolean;
  query: SearchQuery;
  tags: Tag[];
  /** What matches now: the numbers on the tags are counted from it. */
  found: Entry[];
  /** How many of them can be played, and how long they are together. */
  count: number;
  lengthMs: number;
  onChange: (query: SearchQuery) => void;
}) {
  const { t } = useTranslation();
  const counts = tagCounts(found);
  // Its own height, whatever the size of the letters; it slides out from under the bar.
  const [full, setFull] = useState(0);
  const height = useSharedValue(0);
  useEffect(() => {
    height.set(withTiming(open ? full : 0, { duration: OPEN_MS }));
  }, [height, open, full]);
  const style = useAnimatedStyle(() => ({ height: height.get() }));
  return (
    <Animated.View
      className="overflow-hidden bg-sunken"
      style={style}
      pointerEvents={open ? "auto" : "none"}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
    >
      <View
        className="absolute inset-x-0 bottom-0 border-b border-border pb-1"
        onLayout={(e) => setFull(e.nativeEvent.layout.height)}
      >
        {tags.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerClassName="gap-2 px-4 pt-1.5"
          >
            {tags.map((tag) => (
              <TagKey
                key={tag.name}
                tag={tag}
                on={query.tags.includes(tag.name)}
                count={counts.get(tag.name) ?? 0}
                onPress={() => onChange(toggleTag(query, tag.name))}
              />
            ))}
          </ScrollView>
        ) : null}
        <View className="flex-row items-center px-4">
          <Text className="pr-1.5 text-caption text-muted">{t("search.lookIn")}</Text>
          <Place
            label={t("search.name")}
            on={query.inName}
            onPress={() => onChange(toggleField(query, "inName"))}
          />
          <Place
            label={t("search.note")}
            on={query.inNote}
            onPress={() => onChange(toggleField(query, "inNote"))}
          />
          <Mono className="flex-1 text-right text-caption text-muted" numberOfLines={1}>
            {t("search.found", { count, length: formatDuration(lengthMs) })}
          </Mono>
        </View>
      </View>
    </Animated.View>
  );
}
