import { Text as RNText, type TextProps } from "react-native";

import { cn } from "~/lib/cn";

/** Body text. Numbers that change or line up use <Mono>. */
export function Text({ className, ...props }: TextProps) {
  return <RNText {...props} className={cn("font-sans text-body text-ink", className)} />;
}

/** Monospaced digits: times, durations, counters. They never shift as they change. */
export function Mono({ className, ...props }: TextProps) {
  return <RNText {...props} className={cn("font-mono text-body text-ink", className)} />;
}
