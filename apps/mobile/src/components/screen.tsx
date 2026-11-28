import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Image, KeyboardAvoidingView, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { Mono, Text } from "~/components/ui/text";

/**
 * A screen before the diary (connect, sign in, first account, temporary password): the same
 * top bar as the diary's, with the app's name and its red key as a mark; then a title and
 * a line of introduction; then compact panels. It scrolls and moves above the keyboard.
 */
export function FormScreen({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["bottom", "left", "right"]}>
      {/* The bar's colour runs up under the status bar, as everywhere in the app. */}
      <View className="border-b border-border bg-sunken" style={{ paddingTop: insets.top }}>
        <View className="h-12 flex-row items-center gap-2.5 px-4">
          <Image
            source={require("../../assets/icon.png") as number}
            style={{ width: 26, height: 26 }}
            accessibilityIgnoresInvertColors
          />
          <Text className="font-bold">{t("app.name")}</Text>
        </View>
      </View>
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        <ScrollView contentContainerClassName="gap-3 p-4" keyboardShouldPersistTaps="handled">
          <View className="gap-1 px-1 pb-2 pt-2">
            <Text className="font-bold text-display">{title}</Text>
            {intro !== undefined ? <Text className="text-muted">{intro}</Text> : null}
          </View>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** A group of fields or lines under a small heading, as on the settings page. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text className="px-1 text-caption font-semibold uppercase text-muted">{title}</Text>
      <View className="gap-1 rounded-block border border-border bg-card p-3">{children}</View>
    </View>
  );
}

/**
 * A group of lines under a small heading: a flat bordered plate, the app's one container.
 * `edge` colours the plate's left edge, for a panel whose colour says something.
 */
export function Panel({
  title,
  edge,
  children,
}: {
  title: string;
  edge?: string;
  children: ReactNode;
}) {
  return (
    <View className="gap-1.5">
      <Text className="px-1 text-caption font-semibold uppercase text-muted">{title}</Text>
      <View
        className="rounded-block border border-border bg-card"
        style={edge === undefined ? undefined : { borderLeftWidth: 4, borderLeftColor: edge }}
      >
        {children}
      </View>
    </View>
  );
}

/**
 * A label and its value on one line. In a panel each line has a rule under it but the last;
 * `dense` is for lines inside a section of their own, without rules.
 */
export function Line({
  label,
  value,
  last = false,
  dense = false,
}: {
  label: string;
  value: string;
  last?: boolean;
  dense?: boolean;
}) {
  return (
    <View
      className={
        dense
          ? "h-9 flex-row items-center gap-3"
          : `h-11 flex-row items-center gap-3 px-3 ${last ? "" : "border-b border-border"}`
      }
    >
      <Text className="text-muted">{label}</Text>
      <Mono className="flex-1 text-right text-caption" numberOfLines={1}>
        {value}
      </Mono>
    </View>
  );
}
