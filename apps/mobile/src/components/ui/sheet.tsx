// A sheet that comes up from the bottom of the screen: the deck's More, and the menu of
// actions behind a row's three dots. The screen behind it darkens; a tap there closes it.
import type { LucideIcon } from "lucide-react-native";
import { Ellipsis } from "lucide-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { KeyboardAvoidingView, Modal, Pressable, View, type DimensionValue } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "~/components/ui/button";
import { Text } from "~/components/ui/text";
import { tick } from "~/lib/haptics";
import { usePalette } from "~/lib/theme";

export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  height,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string | undefined;
  /** A fixed height; without one the sheet is as tall as what is on it. */
  height?: DimensionValue;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  // It rises its own height, easing to a stop: no overshoot, no hurry.
  const rise = useSharedValue(1);
  useEffect(() => {
    rise.set(open ? withTiming(0, { duration: 320, easing: Easing.out(Easing.cubic) }) : 1);
  }, [rise, open]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: `${rise.get() * 100}%` }] }));
  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      {/* A modal is a window of its own on Android: gestures need their own root in it. */}
      <GestureHandlerRootView style={{ flex: 1 }}>
        {/* The sheet stands under the darkened screen, not over it, so that a keyboard
            (a sheet may hold a field) pushes it up instead of covering it. */}
        <KeyboardAvoidingView
          behavior="padding"
          style={{ flex: 1, backgroundColor: palette.scrim }}
        >
          <Pressable className="flex-1" accessibilityLabel={t("common.close")} onPress={onClose} />
          <Animated.View
            className="gap-4 rounded-t-card border border-b-0 border-wall-edge bg-card px-4"
            style={[{ height, paddingBottom: insets.bottom + 16, elevation: 16 }, style]}
          >
            <View className="gap-0.5 pt-4">
              <Text className="font-bold text-title" numberOfLines={1}>
                {title}
              </Text>
              {subtitle !== undefined ? (
                <Text className="text-caption text-muted" numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {children}
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

export type MenuAction = {
  key: string;
  label: string;
  icon: LucideIcon;
  /** What kind of thing it does, which is its colour: green gives, red takes away. */
  tone: "plain" | "ok" | "warn" | "info" | "danger";
  onPress: () => void;
};

/**
 * The three dots at the end of a row, and the sheet of things that can be done with that
 * row. Every list in the app that offers more than one action per row uses this, so rows
 * stay short and the actions always look and sit alike.
 */
export function RowMenu({
  title,
  subtitle,
  label,
  actions,
}: {
  /** What the row is, at the top of the sheet. */
  title: string;
  subtitle?: string | undefined;
  /** For screen readers: "Actions for …". */
  label: string;
  actions: MenuAction[];
}) {
  const palette = usePalette();
  const [open, setOpen] = useState(false);
  const colors = {
    plain: palette.ink,
    ok: palette.ok,
    warn: palette.accent,
    info: palette.info,
    danger: palette.record,
  };
  return (
    <>
      <Button
        icon={Ellipsis}
        variant="ghost"
        size="md"
        accessibilityLabel={label}
        onPress={() => {
          tick();
          setOpen(true);
        }}
      />
      <Sheet open={open} onClose={() => setOpen(false)} title={title} subtitle={subtitle}>
        <View className="gap-2">
          {actions.map((action) => (
            <Pressable
              key={action.key}
              accessibilityRole="button"
              onPress={() => {
                tick();
                setOpen(false);
                action.onPress();
              }}
            >
              {({ pressed }) => (
                <View
                  className="h-14 flex-row items-center gap-3 rounded-block border px-3"
                  style={{
                    backgroundColor: pressed ? palette.sunken : palette.surface,
                    borderColor: palette.border,
                    // The coloured edge says what kind of action it is.
                    borderLeftWidth: 4,
                    borderLeftColor: colors[action.tone],
                  }}
                >
                  <action.icon size={22} color={colors[action.tone]} />
                  <Text className="flex-1 font-medium">{action.label}</Text>
                </View>
              )}
            </Pressable>
          ))}
        </View>
      </Sheet>
    </>
  );
}
