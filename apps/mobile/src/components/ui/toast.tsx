import { CircleAlert } from "lucide-react-native";
import { View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast, { type ToastConfig } from "react-native-toast-message";

import { Text } from "~/components/ui/text";
import { usePalette } from "~/lib/theme";

function ErrorToast({ title, message }: { title: string; message: string | undefined }) {
  const palette = usePalette();
  return (
    <View
      accessibilityRole="alert"
      className="mx-4 flex-row items-start gap-3 self-stretch rounded-block border border-border bg-card px-3 py-2.5"
      style={{ borderLeftWidth: 4, borderLeftColor: palette.danger }}
    >
      <CircleAlert size={18} color={palette.danger} style={{ marginTop: 1 }} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-semibold">{title}</Text>
        {message !== undefined ? <Text className="text-caption text-muted">{message}</Text> : null}
      </View>
    </View>
  );
}

const config: ToastConfig = {
  error: ({ text1, text2 }) => <ErrorToast title={text1 ?? ""} message={text2} />,
};

/**
 * Where toasts appear: one at the root, and one in each modal window that can be open when
 * a press fails, since a modal is drawn over the root's. The last one mounted shows them.
 */
export function ToastHost() {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  return (
    <Toast
      config={config}
      position="top"
      topOffset={insets.top + 8}
      animationConfig={
        reduceMotion
          ? { type: "timing", duration: 0 }
          : {
              enter: { type: "timing", duration: 180 },
              exit: { type: "timing", duration: 150 },
            }
      }
    />
  );
}
