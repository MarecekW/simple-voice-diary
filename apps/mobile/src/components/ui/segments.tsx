import { View } from "react-native";

import { Button } from "~/components/ui/button";
import { tick } from "~/lib/haptics";

/** One of a few: a row of keys of which the chosen one is lit. */
export function Segments<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: readonly { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <View className="flex-row gap-2 p-2">
      {options.map((option) => (
        <View key={option.key} className="flex-1">
          <Button
            label={option.label}
            variant={option.key === value ? "accent" : "flat"}
            size="md"
            fullWidth
            onPress={() => {
              tick();
              onChange(option.key);
            }}
          />
        </View>
      ))}
    </View>
  );
}
