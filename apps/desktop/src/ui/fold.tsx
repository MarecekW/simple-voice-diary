import { clsx } from "clsx";
import type { ReactNode } from "react";

export const FOLD_MS = 180;

/** Slides open to the height of what is in it, and shut again. */
export function Fold({
  open,
  appears = false,
  onMouseDown,
  children,
}: {
  open: boolean;
  /** Comes in open: it slides there as it is put on the page. */
  appears?: boolean;
  onMouseDown?: (event: React.MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <div
      inert={!open}
      onMouseDown={onMouseDown}
      className={clsx(
        "grid transition-[grid-template-rows,opacity] duration-[180ms] ease-out",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        appears && "animate-[unfold_180ms_ease-out]",
      )}
    >
      <div className="overflow-hidden">{children}</div>
    </div>
  );
}
