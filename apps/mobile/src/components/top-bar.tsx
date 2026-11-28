import { router } from "expo-router";
import { ChevronLeft, Menu } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "~/components/ui/button";
import { SyncChip } from "~/components/sync-chip";
import { Dot } from "~/components/ui/dot";
import { Text } from "~/components/ui/text";
import { useAppUpdate } from "~/lib/diary";
import { usePalette } from "~/lib/theme";

/**
 * The bar at the top of every signed-in screen. Its colour runs up under the Android status
 * bar. The diary shows the sync state, in a word, which opens the sync page, and
 * the menu; other screens show a title and the way back.
 */
export function TopBar({ title }: { title?: string }) {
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
        ) : (
          <>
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
          </>
        )}
      </View>
    </View>
  );
}
