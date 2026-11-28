import { useState } from "react";
import { RefreshControl } from "react-native";

import { usePalette } from "~/lib/theme";

/** Pull-to-refresh for a list or page: give it what "refresh" means there. */
export function useRefresh(refresh: () => Promise<unknown>) {
  const palette = usePalette();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <RefreshControl
      refreshing={refreshing}
      colors={[palette.accent]}
      progressBackgroundColor={palette.card}
      onRefresh={() => {
        setRefreshing(true);
        void refresh()
          .catch(() => undefined)
          .finally(() => setRefreshing(false));
      }}
    />
  );
}
