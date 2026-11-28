import { formatSize, windowBytes } from "@repo/core";
import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { Panel } from "~/components/screen";
import { Button } from "~/components/ui/button";
import { Mono, Text } from "~/components/ui/text";
import {
  CACHE_CHOICES,
  cacheChoice,
  cacheStatus,
  removeOlderCopies,
  setCacheChoice,
  subscribeCache,
  type CacheChoice,
} from "~/lib/cache";
import { useDiary } from "~/lib/diary";
import { tick } from "~/lib/haptics";
import { cn } from "~/lib/cn";

/**
 * Kept on this phone: how many days of recordings are kept ready to play (offline too),
 * with the space each choice takes; what is kept now; what fetching is doing or why it
 * waits; and the copies of older entries kept only because they were played lately.
 */
export function KeptPanel() {
  const { t } = useTranslation();
  const diary = useDiary();
  const status = useSyncExternalStore(subscribeCache, cacheStatus);
  const [choice, setChoice] = useState<CacheChoice>(cacheChoice);
  const [confirming, setConfirming] = useState(false);
  const sizes = Object.fromEntries(
    Object.entries(diary?.serverAudio ?? {}).map(([id, audio]) => [id, audio.sizeBytes ?? 0]),
  );
  // Taken once when the panel opens: the sizes do not need to follow the clock.
  const [now] = useState(Date.now);
  const label = (option: CacheChoice): string =>
    option === null
      ? t("menu.kept.all")
      : option >= 365
        ? t("menu.kept.year")
        : t("menu.cacheDays", { days: option });

  return (
    <Panel title={t("menu.kept.title")}>
      {/* The choices, each with the space it takes, worked out from the recordings' sizes. */}
      <View className="flex-row gap-2 p-2">
        {CACHE_CHOICES.map((option) => {
          const on = option === choice;
          return (
            <View key={String(option)} className="flex-1">
              <Button
                label={label(option)}
                detail={
                  diary === undefined
                    ? "–"
                    : formatSize(
                        windowBytes({ entries: diary.entries, sizes, now, windowDays: option }),
                      )
                }
                variant={on ? "accent" : "flat"}
                size="md"
                fullWidth
                onPress={() => {
                  tick();
                  setChoice(option);
                  setCacheChoice(option);
                }}
              />
            </View>
          );
        })}
      </View>
      <View className="gap-1 px-3 pb-3">
        <Text className="text-caption text-muted">{t("menu.kept.note")}</Text>
        <Line
          label={t("menu.kept.now")}
          value={t("menu.kept.nowValue", { count: status.copies, size: formatSize(status.bytes) })}
        />
        <Line
          label={t("menu.kept.fetching")}
          value={
            status.fetching !== undefined
              ? t("menu.kept.fetchingValue", status.fetching)
              : status.waiting !== undefined
                ? t(`menu.kept.waiting.${status.waiting}`)
                : t("menu.kept.upToDate")
          }
          warn={status.waiting === "space"}
        />
        {status.extra.count > 0 ? (
          <View className="gap-1.5 pt-1">
            <Text className="text-caption text-muted">
              {t("menu.kept.extra", {
                count: status.extra.count,
                size: formatSize(status.extra.bytes),
              })}
            </Text>
            <Button
              label={confirming ? t("menu.kept.removeConfirm") : t("menu.kept.remove")}
              variant={confirming ? "danger" : "hard"}
              size="sm"
              fullWidth
              onPress={() => {
                if (!confirming) {
                  setConfirming(true);
                  return;
                }
                setConfirming(false);
                void removeOlderCopies();
              }}
            />
          </View>
        ) : null}
      </View>
    </Panel>
  );
}

function Line({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <View className="h-8 flex-row items-center gap-3">
      <Text className="text-muted">{label}</Text>
      <Mono
        className={cn("flex-1 text-right text-caption", warn ? "text-accent" : "")}
        numberOfLines={1}
      >
        {value}
      </Mono>
    </View>
  );
}
