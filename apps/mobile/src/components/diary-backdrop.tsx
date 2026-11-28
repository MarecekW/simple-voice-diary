import { deviceZone, formatDuration, localParts } from "@repo/core";
import { type ComponentRef, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BlurTargetView, BlurView } from "expo-blur";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  DISPLAY_HEIGHT,
  KEY,
  KEYS_HEIGHT,
  KEYS_TOP,
  Lamp,
  Legend,
  REC,
} from "~/components/deck-parts";
import { hardColors, hardSurface } from "~/components/ui/button";
import { Mono, Text } from "~/components/ui/text";
import { formatDay } from "~/lib/dates";
import { usePalette } from "~/lib/theme";

/** A sample day: how long before now each entry was made, how long it is, how tall its card. */
const SAMPLE = [
  { minutesAgo: 12, seconds: 25, height: 104, tint: false },
  { minutesAgo: 63, seconds: 8, height: 72, tint: false },
  { minutesAgo: 182, seconds: 47, height: 84, tint: true },
  { minutesAgo: 240, seconds: 3, height: 64, tint: false },
  { minutesAgo: 345, seconds: 116, height: 132, tint: false },
  { minutesAgo: 420, seconds: 9, height: 72, tint: true },
  { minutesAgo: 505, seconds: 31, height: 92, tint: false },
  { minutesAgo: 560, seconds: 4, height: 64, tint: false },
] as const;

const KEYS = ["play", "stop", "rec", "next", "more"] as const;
const IDLE_COUNTER = "00:00.00";

/**
 * The diary screen as it looks with a few entries and nothing playing: the same bars,
 * cards, display and keys, with the app's own words in them. It stands behind the sign-in
 * card, blurred and dimmed. Drawn, not a picture, so it fits any screen.
 */
export function DiaryBackdrop() {
  const { t, i18n } = useTranslation();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const [now] = useState(() => Date.now());
  const target = useRef<ComponentRef<typeof View>>(null);
  const zone = deviceZone();
  const today = localParts(now, zone).date;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute h-full w-full bg-surface"
    >
      {/* Android before 12 shows it sharp under the dimming: the blur there is slow. */}
      <BlurTargetView ref={target} style={{ flex: 1 }}>
        <View className="border-b border-border bg-sunken" style={{ paddingTop: insets.top }}>
          <View className="h-12 flex-row items-center gap-2 px-3">
            <View className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: palette.ok }} />
            <Text className="text-caption font-medium">{t("status.synced")}</Text>
          </View>
        </View>

        <View className="flex-1 overflow-hidden px-4 pt-3">
          <View className="flex-row items-end gap-3 pb-2">
            <Text className="font-bold text-title">{t("day.today")}</Text>
            <Mono className="pb-0.5 text-caption text-muted">
              {formatDay(today, today, i18n.language)}
            </Mono>
          </View>
          {SAMPLE.map((entry, i) => (
            <View key={i} className="flex-row pb-1.5" style={{ height: entry.height + 6 }}>
              <View className="w-[52px] pt-2.5">
                <Mono className="text-caption text-muted">
                  {localParts(now - entry.minutesAgo * 60_000, zone).time}
                </Mono>
              </View>
              <View
                className="flex-1 rounded-block border border-border px-3 py-2"
                style={{ backgroundColor: entry.tint ? palette.tagSage : palette.card }}
              >
                <View className="flex-row items-baseline gap-2">
                  <Text className="flex-1 font-semibold text-muted">{t("day.untitled")}</Text>
                  <Mono className="text-caption text-muted">
                    {formatDuration(entry.seconds * 1000)}
                  </Mono>
                </View>
              </View>
            </View>
          ))}
        </View>

        <View className="border-t border-border bg-card" style={{ paddingBottom: insets.bottom }}>
          <View
            className="mx-4 mt-2 justify-center gap-2 rounded-block border border-border bg-sunken px-3"
            style={{ height: DISPLAY_HEIGHT }}
          >
            <View className="flex-row items-center justify-between">
              <Lamp color={palette.muted} word={t("status.ready")} />
              <Mono className="font-mono-medium text-title">{IDLE_COUNTER}</Mono>
            </View>
            <View className="h-2 rounded-sm bg-border" />
          </View>
          <View
            className="flex-row items-start justify-between px-4"
            style={{ height: KEYS_HEIGHT, paddingTop: KEYS_TOP }}
          >
            {KEYS.map((key) => {
              const rec = key === "rec";
              const color =
                key === "play" ? palette.ok : key === "next" ? palette.brand : palette.ink;
              const colors = hardColors(rec ? "record" : "hard", palette);
              const size = rec ? REC : KEY;
              return (
                <View key={key} className="items-center gap-1">
                  <View
                    style={[
                      {
                        width: size.width,
                        height: size.height,
                        alignItems: "center",
                        justifyContent: "center",
                      },
                      ...(colors === undefined ? [] : hardSurface(colors, false)),
                    ]}
                  >
                    <View
                      style={{
                        width: rec ? 16 : 12,
                        height: rec ? 16 : 12,
                        borderRadius: rec ? 8 : 2,
                        backgroundColor: rec ? palette.onRecord : color,
                      }}
                    />
                  </View>
                  <Legend>{t(`deck.${key}`)}</Legend>
                </View>
              );
            })}
          </View>
        </View>
      </BlurTargetView>
      <BlurView
        blurTarget={target}
        blurMethod="dimezisBlurViewSdk31Plus"
        intensity={30}
        style={StyleSheet.absoluteFill}
      />
      <View className="absolute h-full w-full" style={{ backgroundColor: palette.scrimStrong }} />
    </View>
  );
}
