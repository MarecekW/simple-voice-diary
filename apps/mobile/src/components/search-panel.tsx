// What the diary's bar opens under itself while something is looked for: the tags, where the
// text is looked for, and how much was found.
import {
  formatDuration,
  isSearching,
  tagCounts,
  toggleField,
  toggleTag,
  type Entry,
  type SearchQuery,
  type Tag,
} from "@repo/core";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { TAG_COLORS } from "~/components/entry-row";
import { Mono, Text } from "~/components/ui/text";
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

/** One place the text is looked for: a key with a lamp that is lit while it is. */
function PlaceKey({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const palette = usePalette();
  const lamp = useAnimatedStyle(() => ({
    backgroundColor: withTiming(on ? palette.accent : palette.border, { duration: CHANGE_MS }),
  }));
  return (
    <Pressable
      onPress={() => {
        tick();
        onPress();
      }}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      className="min-h-9 flex-row items-center gap-2 rounded-control border border-wall-edge px-3"
      style={({ pressed }) => ({ backgroundColor: pressed ? palette.border : palette.card })}
    >
      <Animated.View className="h-1 w-3.5 rounded-sm" style={lamp} />
      <Text className="text-caption font-medium">{label}</Text>
    </Pressable>
  );
}

/** A line that slides open to its own height, whatever the size of the letters, and shut again. */
function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [full, setFull] = useState(0);
  const height = useSharedValue(0);
  useEffect(() => {
    height.set(withTiming(open ? full : 0, { duration: OPEN_MS }));
  }, [height, open, full]);
  const style = useAnimatedStyle(() => ({ height: height.get() }));
  return (
    <Animated.View
      className="overflow-hidden"
      style={style}
      pointerEvents={open ? "auto" : "none"}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
    >
      <View
        className="absolute inset-x-0 top-0"
        onLayout={(e) => {
          // While the lines above move, the same height is rounded now up, now down: taking
          // that for a new one would start the slide again on every frame.
          const measured = e.nativeEvent.layout.height;
          setFull((was) => (was !== 0 && Math.abs(was - measured) < 1 ? was : measured));
        }}
      >
        {children}
      </View>
    </Animated.View>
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
  const asked = open && isSearching(query);
  return (
    <View className="bg-sunken">
      <Fold open={open}>
        <View className="h-1.5" />
      </Fold>
      <Fold open={open && tags.length > 0}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-2 px-4 pb-2.5"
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
      </Fold>
      {/* Where to look is a question only once there is a text to look for. */}
      <Fold open={open && query.text.trim() !== ""}>
        <View className="flex-row items-center gap-2 px-4 pb-2.5">
          <Text className="text-caption text-muted">{t("search.lookIn")}</Text>
          <PlaceKey
            label={t("search.name")}
            on={query.inName}
            onPress={() => onChange(toggleField(query, "inName"))}
          />
          <PlaceKey
            label={t("search.note")}
            on={query.inNote}
            onPress={() => onChange(toggleField(query, "inNote"))}
          />
        </View>
      </Fold>
      <Fold open={asked}>
        <View className="flex-row items-center border-t border-border px-4 py-2">
          <Text className="flex-1 text-caption font-medium">{t("search.count", { count })}</Text>
          <Mono className="text-caption text-muted">{formatDuration(lengthMs)}</Mono>
        </View>
      </Fold>
      <Fold open={open}>
        <View className="h-px bg-border" />
      </Fold>
    </View>
  );
}
