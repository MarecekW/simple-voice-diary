import { Square, SquareCheck } from "lucide-react-native";
import { Pressable } from "react-native";

import { Text } from "~/components/ui/text";
import { tick } from "~/lib/haptics";
import { usePalette } from "~/lib/theme";

/**
 * A setting that is on or off: a line of a panel with a tick box. Each line has a rule under
 * it but the last.
 */
export function Toggle({
  label,
  on,
  last = false,
  disabled = false,
  onChange,
}: {
  label: string;
  on: boolean;
  last?: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const palette = usePalette();
  return (
    <Pressable
      onPress={() => {
        tick();
        onChange(!on);
      }}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled }}
      className={`min-h-12 flex-row items-center gap-3 px-3 py-2 ${last ? "" : "border-b border-border"}`}
      style={{ opacity: disabled ? 0.45 : 1 }}
    >
      <Text className="flex-1">{label}</Text>
      {on ? (
        <SquareCheck size={24} color={palette.ok} />
      ) : (
        <Square size={24} color={palette.muted} />
      )}
    </Pressable>
  );
}
