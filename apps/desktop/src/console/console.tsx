// The console: the right-hand column of the window, there in every place, laid out like the face of
// a hi-fi. At the top its two windows: the display, which shows whatever the machine is doing
// (playing or recording), and under it the note of what plays. Then the keys in two rows, the
// transport and the speeds. At the bottom, apart, the recorder's three keys. Every part has a fixed
// place and size; only the note's window takes up the room a taller window gives.
import { clsx } from "clsx";

import { useAppState } from "../lib/app-state";
import { dragRegion } from "../ui/drag-region";
import { Display, NoteWindow } from "./display";
import { Recorder } from "./recorder";
import { Speeds, Transport } from "./transport";

export const CONSOLE_WIDTH = 380;

export function Console() {
  const mac = useAppState((s) => s.platform === "macos");
  return (
    <aside
      className="flex h-full shrink-0 flex-col border-l border-border bg-card px-4 pb-3.5"
      style={{ width: CONSOLE_WIDTH }}
    >
      {/* The window's top edge on the Mac: empty, and a handle to move the window by. */}
      <div {...dragRegion} className={clsx("shrink-0", mac ? "h-7" : "h-3.5")} />
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <Display />
        <NoteWindow />
        <Transport />
        <Speeds />
      </div>
      <div className="mt-3.5 h-px shrink-0 bg-border" />
      <div className="mt-3">
        <Recorder />
      </div>
    </aside>
  );
}
