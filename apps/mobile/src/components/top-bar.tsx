import { NO_SEARCH, type SearchQuery } from "@repo/core";
import { router } from "expo-router";
import { ChevronLeft, Menu, Search, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { Pressable, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "~/components/ui/button";
import { SyncChip } from "~/components/sync-chip";
import { Dot } from "~/components/ui/dot";
import { Text } from "~/components/ui/text";
import { useAppUpdate } from "~/lib/diary";
import { usePalette } from "~/lib/theme";

export type BarSearch = {
  /** What is looked for; undefined while the search is closed. */
  query: SearchQuery | undefined;
  /** No search can be opened now (something is being recorded). */
  disabled: boolean;
  /** Opens the search, changes it, or closes it with undefined. */
  onChange: (query: SearchQuery | undefined) => void;
};

/**
 * The bar at the top of every signed-in screen. Its colour runs up under the Android status
 * bar. The diary shows the sync state, in a word, which opens the sync page, and
 * the search and the menu; other screens show a title and the way back. While something is
 * looked for, the diary's bar is the field it is typed in.
 */
export function TopBar({ title, search }: { title?: string; search?: BarSearch }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const update = useAppUpdate();
  return (
    <View className="border-b border-border bg-sunken" style={{ paddingTop: insets.top }}>
      <View className="h-12 flex-row items-center gap-1 pr-1.5" style={{ paddingLeft: 4 }}>
        {title !== undefined ? (
          <>
            {/* The way back: a ghost key like the menu's, which shows a face while pressed. */}
            <Button
              icon={ChevronLeft}
              iconSize={24}
              iconColor={palette.ink}
              variant="ghost"
              size="md"
              accessibilityLabel={t("common.back")}
              onPress={() => router.back()}
            />
            <Text className="flex-1 font-bold text-title" numberOfLines={1}>
              {title}
            </Text>
          </>
        ) : search?.query !== undefined ? (
          <SearchField query={search.query} onChange={search.onChange} />
        ) : (
          <Animated.View
            key="bar"
            entering={FadeIn.duration(SWAP_MS)}
            exiting={FadeOut.duration(SWAP_MS)}
            className="flex-1 flex-row items-center gap-1"
          >
            {/* The sync state is a key: it opens the sync page. */}
            <Pressable
              onPress={() => router.push("/sync")}
              accessibilityRole="button"
              accessibilityLabel={t("sync.open")}
              className="h-9 justify-center rounded-control px-2"
              style={({ pressed }) => ({ backgroundColor: pressed ? palette.border : undefined })}
            >
              <SyncChip />
            </Pressable>
            <View className="flex-1" />
            {search !== undefined ? (
              <Button
                icon={Search}
                variant="ghost"
                size="md"
                disabled={search.disabled}
                accessibilityLabel={t("search.open")}
                onPress={() => search.onChange(NO_SEARCH)}
              />
            ) : null}
            {/* A dot on the menu while there is an update: Settings says what it is. */}
            <View>
              <Button
                icon={Menu}
                variant="ghost"
                size="md"
                accessibilityLabel={t(update === undefined ? "menu.open" : "menu.openWithUpdate")}
                onPress={() => router.push("/settings")}
              />
              <Dot on={update !== undefined} style={{ top: 9, right: 9 }} />
            </View>
          </Animated.View>
        )}
      </View>
    </View>
  );
}

const SWAP_MS = 180;

/** The field, with the way out of the search before it and the key that empties it after. */
function SearchField({
  query,
  onChange,
}: {
  query: SearchQuery;
  onChange: (query: SearchQuery | undefined) => void;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const empty = query.text === "" && query.tags.length === 0;
  return (
    <Animated.View
      key="search"
      entering={FadeIn.duration(SWAP_MS)}
      exiting={FadeOut.duration(SWAP_MS)}
      className="flex-1 flex-row items-center gap-1"
    >
      <Button
        icon={ChevronLeft}
        iconSize={24}
        iconColor={palette.ink}
        variant="ghost"
        size="md"
        accessibilityLabel={t("search.close")}
        onPress={() => onChange(undefined)}
      />
      <TextInput
        autoFocus
        value={query.text}
        onChangeText={(text) => onChange({ ...query, text })}
        placeholder={t("search.placeholder")}
        placeholderTextColor={palette.muted}
        accessibilityLabel={t("search.open")}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        textAlignVertical="center"
        style={{ includeFontPadding: false }}
        className="h-10 flex-1 rounded-control border border-border bg-surface px-3 py-0 font-sans text-body text-ink"
      />
      <Button
        icon={X}
        variant="ghost"
        size="md"
        disabled={empty}
        accessibilityLabel={t("search.clear")}
        onPress={() => onChange({ ...query, text: "", tags: [] })}
      />
    </Animated.View>
  );
}
