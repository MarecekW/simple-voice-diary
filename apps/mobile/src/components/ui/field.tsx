import { TextInput, View, type TextInputProps } from "react-native";

import { Text } from "~/components/ui/text";
import { cn } from "~/lib/cn";
import { usePalette } from "~/lib/theme";

type Props = TextInputProps & {
  label: string;
  /** A quiet line under the field. */
  hint?: string | undefined;
  mono?: boolean;
};

/** A labelled text input. The line under it has a fixed height, so a hint coming or going shifts nothing. */
export function Field({ label, hint, mono = false, className, ...props }: Props) {
  const palette = usePalette();
  return (
    <View className="gap-1">
      <Text className="text-caption font-medium text-muted">{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor={palette.muted}
        textAlignVertical="center"
        style={{ includeFontPadding: false }}
        className={cn(
          // On a panel: a step back from it, like the display window of the deck.
          // No padding above and below: Android adds its own, which leaves too little room
          // for the line and cuts the tops off the letters (the monospaced ones most).
          "h-11 rounded-control border border-border bg-surface px-3 py-0 text-body text-ink",
          mono ? "font-mono" : "font-sans",
          className,
        )}
      />
      <Text className="min-h-5 text-caption text-muted" numberOfLines={1}>
        {hint ?? ""}
      </Text>
    </View>
  );
}
