// Buttons. Two families:
//  - HARD: a raised key with a face, a 1px edge and a 3px wall that it sinks into when
//    pressed. For actions that commit: primary, record, delete.
//  - FLAT: utility actions.
// React Native has no box-shadow, so the wall is a thick bottom border.
import type { LucideIcon } from "lucide-react-native";
import { useEffect } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { Mono, Text } from "~/components/ui/text";
import { cn } from "~/lib/cn";
import { HARD_WALL, HARD_WALL_PRESSED, RADIUS, usePalette, type Palette } from "~/lib/theme";

export type ButtonVariant =
  "accent" | "hard" | "info" | "share" | "save" | "record" | "danger" | "flat" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

/** One table of sizes, so a control beside a button can match it exactly. */
export const BUTTON_SIZES: Record<
  ButtonSize,
  { height: number; paddingX: number; text: string; icon: number }
> = {
  sm: { height: 36, paddingX: 12, text: "text-caption", icon: 16 },
  md: { height: 44, paddingX: 16, text: "text-body", icon: 18 },
  lg: { height: 52, paddingX: 20, text: "text-body", icon: 20 },
};

type Hard = { face: string; edge: string; wall: string; text: string };

/** How long a key takes to change what it is: its colours, its words, being put out. */
const CHANGE_MS = 180;

function hardColors(variant: ButtonVariant, p: Palette): Hard | undefined {
  switch (variant) {
    case "accent":
      return { face: p.accent, edge: p.accentEdge, wall: p.accentEdge, text: p.onAccent };
    case "record":
    case "danger":
      return { face: p.record, edge: p.recordEdge, wall: p.recordEdge, text: p.onRecord };
    case "hard":
      return { face: p.card, edge: p.wallEdge, wall: p.wall, text: p.ink };
    // A tinted key: a pale face, the symbol in the strong colour,
    // and the neutral edge and wall of any other key.
    case "info":
      return { face: p.infoSoft, edge: p.wallEdge, wall: p.wall, text: p.info };
    case "share":
      return { face: p.shareSoft, edge: p.wallEdge, wall: p.wall, text: p.share };
    case "save":
      return { face: p.saveSoft, edge: p.wallEdge, wall: p.wall, text: p.save };
    default:
      return undefined;
  }
}

/** The raised look, shared by every hard control (the record key uses it too). */
export function hardSurface(colors: Hard, pressed: boolean): ViewStyle[] {
  return [
    {
      backgroundColor: colors.face,
      borderColor: colors.edge,
      borderBottomColor: colors.wall,
      borderWidth: 1,
      borderBottomWidth: pressed ? HARD_WALL_PRESSED : HARD_WALL,
      borderRadius: RADIUS.block,
    },
    pressed ? { transform: [{ translateY: HARD_WALL - HARD_WALL_PRESSED }] } : {},
  ];
}
export { hardColors };

type Props = {
  /** Omit for an icon-only button; then pass `accessibilityLabel`. */
  label?: string;
  /** A second, smaller line under the label (a figure: a size, a count). The key grows to fit it. */
  detail?: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  /** The symbol's size and colour, when the size's own would not suit the place. */
  iconSize?: number;
  iconColor?: string;
  disabled?: boolean;
  /** Shows a spinner over the content. The button keeps its width. */
  loading?: boolean;
  fullWidth?: boolean;
  /** A fixed width, so a button whose label changes with state does not shift its neighbours. */
  width?: number;
  accessibilityLabel?: string;
};

export function Button({
  label,
  detail,
  onPress,
  variant = "hard",
  size = "md",
  icon: Icon,
  iconSize,
  iconColor,
  disabled = false,
  loading = false,
  fullWidth = false,
  width,
  accessibilityLabel,
}: Props) {
  const palette = usePalette();
  const hard = hardColors(variant, palette);
  const sizing = BUTTON_SIZES[size];
  const inactive = disabled || loading;
  const textColor = hard?.text ?? (variant === "ghost" ? palette.muted : palette.ink);
  const face = useSharedValue(0);
  const faceStyle = useAnimatedStyle(() => ({ opacity: face.get() }));
  // A key that changes what it is (armed in red, lit as the chosen one, put out) does so
  // by fading, never by a jump: the house rule for every change on screen.
  const surface = hard ?? {
    face: variant === "flat" ? palette.card : "transparent",
    edge: variant === "flat" ? palette.border : "transparent",
    wall: variant === "flat" ? palette.border : "transparent",
    text: textColor,
  };
  const colorStyle = useAnimatedStyle(() => ({
    backgroundColor: withTiming(surface.face, { duration: CHANGE_MS }),
    borderColor: withTiming(surface.edge, { duration: CHANGE_MS }),
    borderBottomColor: withTiming(surface.wall, { duration: CHANGE_MS }),
    opacity: withTiming(inactive ? 0.5 : 1, { duration: CHANGE_MS }),
  }));
  // New words fade in where the old ones stood.
  const words = useSharedValue(1);
  const wordsStyle = useAnimatedStyle(() => ({ opacity: words.get() }));
  useEffect(() => {
    words.set(0.2);
    words.set(withTiming(1, { duration: CHANGE_MS }));
  }, [label, detail, words]);
  const box: ViewStyle = {
    // The wall is part of the height, so a hard and a flat button of one size line up.
    height: detail === undefined ? sizing.height : sizing.height + 16,
    // A two-line key sits in a row of narrow choices: its words get the width.
    paddingHorizontal: label === undefined ? 0 : detail === undefined ? sizing.paddingX : 4,
    width: width ?? (label === undefined ? sizing.height : undefined),
  };

  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => face.set(withTiming(1, { duration: 70 }))}
      onPressOut={() => face.set(withTiming(0, { duration: 220 }))}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={fullWidth ? styles.fullWidth : undefined}
    >
      {({ pressed }) => (
        <Animated.View
          style={[
            styles.base,
            box,
            hard !== undefined
              ? hardSurface(hard, pressed && !inactive)
              : {
                  borderRadius: RADIUS.block,
                  borderWidth: variant === "flat" ? 1 : 0,
                  overflow: "hidden",
                },
            colorStyle,
          ]}
        >
          {/* Every key answers a press where it is pressed. A hard key sinks; a flat or a
              ghost one, which cannot, darkens: quickly in, and out a little more slowly. */}
          {hard === undefined ? (
            <Animated.View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: variant === "flat" ? palette.sunken : palette.border },
                faceStyle,
              ]}
            />
          ) : null}
          <Animated.View style={[styles.content, loading ? styles.hidden : wordsStyle]}>
            {Icon !== undefined ? (
              <Icon size={iconSize ?? sizing.icon} color={iconColor ?? textColor} />
            ) : null}
            {label !== undefined ? (
              <View style={styles.lines}>
                <Text
                  className={cn("font-semibold", sizing.text)}
                  style={{ color: textColor }}
                  numberOfLines={1}
                >
                  {label}
                </Text>
                {detail !== undefined ? (
                  <Mono className="text-[11px]" style={{ color: textColor, opacity: 0.75 }}>
                    {detail}
                  </Mono>
                ) : null}
              </View>
            ) : null}
          </Animated.View>
          {loading ? (
            <View style={styles.overlay} pointerEvents="none">
              <ActivityIndicator color={textColor} />
            </View>
          ) : null}
        </Animated.View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: "center", justifyContent: "center" },
  content: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  lines: { alignItems: "center", gap: 2 },
  hidden: { opacity: 0 },
  overlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  fullWidth: { alignSelf: "stretch" },
});
