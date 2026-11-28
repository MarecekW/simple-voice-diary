// The toast: a flat card at the top of the window, over the place and never over the console's
// keys. It lies over what is there, so it shifts nothing.
import { CircleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useLastOpen } from "../lib/last-open";
import { useStore } from "../lib/store";
import { type Toast, toast, toasts } from "../lib/toast";

const SHOW_MS = 4000;
const FADE_MS = 180;
/** Under the bar at the top of a place. */
const TOP = 60;

function Card({ said, isOpen }: { said: Toast; isOpen: boolean }) {
  const { t } = useTranslation();
  // Drawn out of place once first, so that coming in is a change to slide through.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setEntered(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  const shown = entered && isOpen;
  return (
    <div
      className="pointer-events-auto relative flex w-[380px] max-w-full items-start gap-2.5 overflow-hidden rounded-block border border-border bg-card py-2.5 pl-4 pr-2 transition-[transform,opacity] ease-out"
      style={{
        transitionDuration: `${String(FADE_MS)}ms`,
        transform: shown ? "none" : "translateY(-8px)",
        opacity: shown ? 1 : 0,
      }}
      // Only while it has the focus: Escape is otherwise the window's.
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        toast.dismiss(said.id);
      }}
    >
      <span className="absolute inset-y-0 left-0 w-[3px] bg-danger" />
      <CircleAlert className="mt-px size-4 shrink-0 text-danger" strokeWidth={2.4} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-semibold text-ink">{said.title}</span>
        {said.message !== undefined && (
          <span className="text-caption text-muted">{said.message}</span>
        )}
      </div>
      <button
        type="button"
        aria-label={t("toast.close")}
        onClick={() => {
          toast.dismiss(said.id);
        }}
        className="flex size-6 shrink-0 items-center justify-center rounded-control text-muted transition-colors duration-[120ms] hover:bg-sunken"
      >
        <X className="size-3.5" strokeWidth={2.4} />
      </button>
    </div>
  );
}

/** Draws the toast, centred between `left` and `right` (the rail and the console). */
export function Toaster({ left = 0, right = 0 }: { left?: number; right?: number }) {
  const current = useStore(toasts);
  const [said, gone] = useLastOpen(current);
  useEffect(() => {
    if (current === null) {
      const timer = setTimeout(gone, FADE_MS);
      return () => {
        clearTimeout(timer);
      };
    }
    const timer = setTimeout(() => {
      toast.dismiss(current.id);
    }, SHOW_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [current, gone]);
  return (
    // Always there, so that what appears in it is read out.
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed z-[60] flex justify-center px-4"
      style={{ top: TOP, left, right }}
    >
      {said && <Card key={said.id} said={said} isOpen={current !== null} />}
    </div>
  );
}
