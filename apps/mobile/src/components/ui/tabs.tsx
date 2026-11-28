import { Pressable, View } from "react-native";

import { Dot } from "~/components/ui/dot";
import { Text } from "~/components/ui/text";
import { usePalette } from "~/lib/theme";

/**
 * A row of tabs under the top bar: the chosen one is raised on the page's colour. A tab with
 * `dot` has something in it that wants attention.
 */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly { key: T; label: string; dot?: boolean }[];
  value: T;
  onChange: (key: T) => void;
}) {
  const palette = usePalette();
  return (
    <View className="flex-row gap-1 border-b border-border bg-sunken px-3 pt-1.5">
      {tabs.map((tab) => {
        const on = tab.key === value;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            className="h-10 flex-1 items-center justify-center rounded-t-block border border-b-0"
            style={{
              backgroundColor: on ? palette.surface : "transparent",
              borderColor: on ? palette.border : "transparent",
              // The chosen tab sits on the line under the row, joining it to the page.
              marginBottom: -1,
            }}
          >
            <View>
              <Text className={on ? "font-semibold" : "text-muted"} numberOfLines={1}>
                {tab.label}
              </Text>
              <Dot on={tab.dot === true} style={{ top: 1, right: -11 }} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
