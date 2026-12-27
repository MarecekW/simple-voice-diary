import { deviceZone, formatDuration, localParts } from "@repo/core";
import { useRouter } from "expo-router";
import { FileText, Play, Square, Undo2 } from "lucide-react-native";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { TopBar } from "~/components/top-bar";
import { RowMenu } from "~/components/ui/sheet";
import { Mono, Text } from "~/components/ui/text";
import { formatShortDate, useNow } from "~/lib/dates";
import { tendCache } from "~/lib/cache";
import { lengthOf, useDiary } from "~/lib/diary";
import { act, syncNow, syncAtOnce } from "~/lib/engine";
import { toast } from "~/lib/toast";
import { getPlayerHead, play, stop, subscribePlayer } from "~/lib/player";
import { usePalette } from "~/lib/theme";
import { useRefresh } from "~/lib/use-refresh";

/**
 * Recently deleted: entries in the trash, newest first. Each can be listened
 * to, restored or opened, from the menu behind its three dots.
 */
export default function TrashScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const diary = useDiary();
  const today = localParts(useNow(), deviceZone()).date;
  const deleted = (diary?.entries ?? [])
    .filter((e) => e.deletedAt !== null)
    .sort((a, b) => ((a.deletedAt ?? "") < (b.deletedAt ?? "") ? 1 : -1));

  const refreshControl = useRefresh(() => syncAtOnce().then(tendCache));
  const palette = usePalette();
  const playingId = useSyncExternalStore(subscribePlayer, () => getPlayerHead().entryId);
  // There is no deck on this page: what was started here stops when the page is left.
  // Only that: a day playing from the diary goes on.
  const startedHere = useRef<string | undefined>(undefined);
  useEffect(
    () => () => {
      if (startedHere.current !== undefined && getPlayerHead().entryId === startedHere.current)
        stop();
    },
    [],
  );

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["bottom", "left", "right"]}>
      <TopBar title={t("trash.title")} />
      <ScrollView contentContainerClassName="gap-2 p-4" refreshControl={refreshControl}>
        <Text className="pb-2 text-caption text-muted">{t("trash.note")}</Text>
        {deleted.length === 0 ? (
          <Text className="py-10 text-center text-muted">{t("trash.empty")}</Text>
        ) : null}
        {deleted.map((entry) => {
          const parts = localParts(entry.pinnedAt, entry.pinnedTz);
          const length = lengthOf(diary, entry.id);
          const playing = entry.id === playingId;
          return (
            <View
              key={entry.id}
              className="h-16 flex-row items-center gap-3 rounded-block border border-border bg-card pl-3 pr-1"
              // The one being listened to is marked as a playing entry is on the diary.
              style={playing ? { borderColor: palette.ok, borderLeftWidth: 4 } : undefined}
            >
              <View className="min-w-0 flex-1">
                <Text
                  className={entry.title === null ? "font-semibold text-muted" : "font-semibold"}
                  numberOfLines={1}
                >
                  {entry.title ?? t("day.untitled")}
                </Text>
                <Mono className="text-caption text-muted" numberOfLines={1}>
                  {formatShortDate(parts.date, today, i18n.language)} · {parts.time}
                  {length === undefined ? "" : ` · ${formatDuration(length)}`}
                </Mono>
              </View>
              <RowMenu
                title={entry.title ?? t("day.untitled")}
                subtitle={`${formatShortDate(parts.date, today, i18n.language)} · ${parts.time}`}
                label={t("trash.actions")}
                actions={[
                  // The only way to know what a nameless recording is: listen to it.
                  playing
                    ? {
                        key: "stop",
                        label: t("trash.stop"),
                        icon: Square,
                        tone: "plain",
                        onPress: stop,
                      }
                    : {
                        key: "play",
                        label: t("trash.play"),
                        icon: Play,
                        tone: "ok",
                        onPress: () => {
                          startedHere.current = entry.id;
                          play(
                            [
                              {
                                id: entry.id,
                                stored: entry.audioStatus === "ready",
                                day: parts.date,
                                loudnessLufs: diary?.serverAudio[entry.id]?.loudnessLufs ?? null,
                                title: entry.title ?? t("day.untitled"),
                                subtitle: `${formatShortDate(parts.date, today, i18n.language)} · ${parts.time}`,
                              },
                            ],
                            { alone: true },
                          );
                        },
                      },
                  {
                    key: "restore",
                    label: t("entry.restore"),
                    icon: Undo2,
                    tone: "info",
                    onPress: () => {
                      if (playing) stop();
                      void act({ action: "restoreEntry", id: entry.id }).then(syncNow, () =>
                        toast.error(t("failed.restore"), t("errors.generic")),
                      );
                    },
                  },
                  {
                    key: "open",
                    label: t("trash.open"),
                    icon: FileText,
                    tone: "plain",
                    onPress: () =>
                      router.push({ pathname: "/entry/[id]", params: { id: entry.id } }),
                  },
                ]}
              />
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
