// Tables drawn by the app: cells of fixed width under small headings, a hairline between rows, on a
// plate. The system's table would bring its own chrome.
import { clsx } from "clsx";
import type { HTMLAttributes, ReactNode } from "react";

export function TableLine({
  isHeading = false,
  isLast = false,
  className,
  children,
  ...rest
}: {
  isHeading?: boolean;
  isLast?: boolean;
  className?: string;
  children: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      className={clsx(
        "flex items-center gap-3 pl-3 pr-1",
        isHeading ? "h-[30px] bg-sunken" : "h-11",
        !isLast && "border-b border-border",
        className,
      )}
    >
      {children}
    </div>
  );
}

const ALIGN = { left: "text-left justify-start", right: "text-right justify-end" } as const;

/** A column's heading. Without a width it takes what is left. */
export function Heading({
  text,
  width,
  align = "left",
}: {
  text: string;
  width?: number;
  align?: keyof typeof ALIGN;
}) {
  return (
    <span
      className={clsx(
        "truncate font-mono text-[10px] font-medium uppercase tracking-[0.3px] text-muted",
        width === undefined ? "min-w-0 flex-1" : "shrink-0",
        ALIGN[align],
      )}
      style={{ width }}
    >
      {text}
    </span>
  );
}

/** A cell of figures or dates. */
export function Figure({
  text,
  width,
  align = "left",
}: {
  text: string;
  width?: number;
  align?: keyof typeof ALIGN;
}) {
  return (
    <span
      className={clsx(
        "shrink-0 truncate font-mono text-caption tabular-nums text-muted",
        ALIGN[align],
      )}
      style={{ width }}
    >
      {text}
    </span>
  );
}

export function TablePlate({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-block border border-border bg-card">
      {children}
    </div>
  );
}
