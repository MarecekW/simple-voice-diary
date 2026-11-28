import { View } from "react-native";

import { Text } from "~/components/ui/text";
import { cn } from "~/lib/cn";

export type ChipTone = "neutral" | "ok" | "warn" | "error" | "record";

const MARK: Record<ChipTone, string> = {
  neutral: "bg-muted",
  ok: "bg-ok",
  warn: "bg-accent",
  error: "bg-danger",
  record: "bg-record rounded-full",
};

/** A piece of state: always a word with a mark, never colour alone. */
export function Chip({
  label,
  tone = "neutral",
  bare = false,
  minWidth,
  color,
}: {
  label: string;
  tone?: ChipTone;
  bare?: boolean;
  minWidth?: number;
  /** The label's colour, for a chip on a strongly coloured ground. */
  color?: string | undefined;
}) {
  return (
    <View
      className={cn(
        "flex-row items-center gap-1.5",
        bare ? "" : "rounded-control border border-border bg-card px-2 py-0.5",
        tone === "error" && !bare ? "border-danger" : "",
      )}
      style={minWidth !== undefined ? { minWidth } : undefined}
    >
      <View className={cn("h-2 w-2 rounded-sm", MARK[tone])} />
      <Text
        className="text-caption font-medium"
        style={color !== undefined ? { color } : undefined}
      >
        {label}
      </Text>
    </View>
  );
}
