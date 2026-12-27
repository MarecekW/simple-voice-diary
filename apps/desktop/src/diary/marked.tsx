import { hitsIn } from "@repo/core";
import type { ReactNode } from "react";

/** A text with what was looked for marked in it. */
export function Marked({ text, find }: { text: string; find: string }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [from, to] of hitsIn(text, find)) {
    parts.push(
      text.slice(at, from),
      <mark key={from} className="rounded-[2px] bg-accent text-on-accent">
        {text.slice(from, to)}
      </mark>,
    );
    at = to;
  }
  parts.push(text.slice(at));
  return parts;
}
