import { useTranslation } from "react-i18next";
import { Linking, Platform, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { Panel } from "~/components/screen";
import { Button } from "~/components/ui/button";
import { Text } from "~/components/ui/text";
import { CLIENT_VERSION } from "~/lib/api";
import { useAppUpdate } from "~/lib/diary";
import { appDownloadUrl, RELEASES_URL, releaseNotesUrl } from "~/lib/release";
import { usePalette } from "~/lib/theme";

/**
 * A newer app, said as the good news it is: a panel of its own at the top of the app's tab,
 * with the key that fetches that version and the way to what it brings. When the server
 * refuses this app, the same panel says the update is needed to sync again. The edge is the
 * news: accent for new, danger for needed.
 */
export function UpdatePanel() {
  const { t } = useTranslation();
  const palette = usePalette();
  const update = useAppUpdate();
  if (update === undefined) return null;
  const needed = update.kind === "needed";
  const version = update.version;
  return (
    <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(180)}>
      <Panel
        title={t(needed ? "menu.update.headingNeeded" : "menu.update.heading")}
        edge={needed ? palette.danger : palette.accent}
      >
        <View className="gap-5 p-5">
          <View className="gap-1.5">
            <Text className="font-bold text-title">
              {needed ? t("menu.update.titleNeeded") : t("menu.update.title", { version })}
            </Text>
            <Text className="text-muted">
              {t(needed ? "menu.update.bodyNeeded" : "menu.update.body")}
            </Text>
            <Text className="text-caption text-muted">
              {t("menu.update.current", { version: CLIENT_VERSION })}
            </Text>
          </View>
          {version === "" ? (
            <Button
              label={t("menu.update.getAny")}
              variant="accent"
              size="lg"
              fullWidth
              onPress={() => void Linking.openURL(RELEASES_URL)}
            />
          ) : (
            <View className="gap-2">
              {/* The release has no iOS build to download: there, the key opens the release's
                  page, which is also where the notes are, so it is the only key. */}
              <Button
                label={t("menu.update.get", { version })}
                variant="accent"
                size="lg"
                fullWidth
                onPress={() =>
                  void Linking.openURL(
                    Platform.OS === "ios" ? releaseNotesUrl(version) : appDownloadUrl(version),
                  )
                }
              />
              {Platform.OS === "ios" ? null : (
                <Button
                  label={t("menu.update.notes")}
                  variant="flat"
                  fullWidth
                  onPress={() => void Linking.openURL(releaseNotesUrl(version))}
                />
              )}
            </View>
          )}
        </View>
      </Panel>
    </Animated.View>
  );
}
