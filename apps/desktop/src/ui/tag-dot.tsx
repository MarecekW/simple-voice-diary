import { clsx } from "clsx";

import { tagBackground } from "../lib/tag-colors";

/** A tag's colour beside its name, outlined so that a pale one is seen too; nothing without one. */
export function TagDot({ color }: { color: string | null }) {
  if (color === null) return null;
  return (
    <span className={clsx("size-2.5 rounded-full border border-wall-edge", tagBackground(color))} />
  );
}
