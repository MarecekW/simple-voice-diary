import type { Tag } from "@repo/core";
import { View } from "react-native";

import { TAG_COLORS } from "~/components/entry-row";
import { usePalette } from "~/lib/theme";

/** A tag's colour beside its name, outlined so that a pale one is seen too; nothing without one. */
export function TagDot({ tag }: { tag: Tag }) {
  const palette = usePalette();
  const token = tag.color === null ? undefined : TAG_COLORS[tag.color];
  if (token === undefined) return null;
  return (
    <View
      className="h-2.5 w-2.5 rounded-full border border-wall-edge"
      style={{ backgroundColor: palette[token] }}
    />
  );
}
