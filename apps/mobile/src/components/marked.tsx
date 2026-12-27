import { hitsIn } from "@repo/core";
import type { ReactNode } from "react";

import { Text as RNText } from "react-native";
import { usePalette } from "~/lib/theme";

/** A text with what was looked for marked in it, to be put inside a `Text`. */
export function Marked({ text, find }: { text: string; find: string }) {
  const palette = usePalette();
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [from, to] of hitsIn(text, find)) {
    parts.push(
      text.slice(at, from),
      // The size and weight are the line's own.
      <RNText key={from} style={{ backgroundColor: palette.accent, color: palette.onAccent }}>
        {text.slice(from, to)}
      </RNText>,
    );
    at = to;
  }
  parts.push(text.slice(at));
  return parts;
}
