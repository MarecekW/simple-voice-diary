// Rows that change places in a list: dragged by a grip, or moved with the keyboard. React draws the
// new order once; until then the rows are only shifted, so nothing jumps when one is let go.
import { moved, placeOf } from "@repo/core";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { flushSync } from "react-dom";

const SLIDE = "transform 180ms ease-out";
/** How near an edge of the scrolled part a pointer scrolls it, and how far with each frame. */
const EDGE = 36;
const SCROLL_STEP = 6;
/** How far a pointer goes before it moves a row: a press alone gives no order. */
const MOVED = 4;

interface Drag {
  key: string;
  keys: readonly string[];
  /** Where in the row it was taken. */
  grab: number;
  pointerY: number;
  takenAt: number;
  hasMoved: boolean;
  height: number;
  place: number;
  frame: number;
}

export function useRowDrag({
  keys,
  onLift,
  onOrder,
}: {
  keys: readonly string[];
  /** A row is lifted: whatever is folded out is to be shut. */
  onLift: () => void;
  onOrder: (keys: string[]) => void;
}) {
  const [lifted, setLifted] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  const drag = useRef<Drag | null>(null);

  /** Changes the order and slides every row from where it is seen to where it now belongs. */
  const slideInto = (change: () => void) => {
    const seen = new Map([...rows.current].map(([k, el]) => [k, el.getBoundingClientRect().top]));
    // Moving its element in the page takes the keyboard away from a button in it.
    const focused = document.activeElement;
    flushSync(change);
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
    for (const el of rows.current.values()) {
      el.style.transition = "none";
      el.style.transform = "";
    }
    const now = new Map([...rows.current].map(([k, el]) => [k, el.getBoundingClientRect().top]));
    for (const [k, el] of rows.current) {
      const by = (seen.get(k) ?? 0) - (now.get(k) ?? 0);
      if (seen.has(k) && by !== 0) el.style.transform = `translateY(${String(by)}px)`;
    }
    requestAnimationFrame(() => {
      for (const el of rows.current.values()) {
        el.style.transition = SLIDE;
        el.style.transform = "";
      }
    });
  };

  const end = useCallback((order: (d: Drag, from: number) => void) => {
    const d = drag.current;
    if (d === null) return;
    cancelAnimationFrame(d.frame);
    drag.current = null;
    order(d, d.keys.indexOf(d.key));
  }, []);

  const follow = () => {
    const d = drag.current;
    const el = d === null ? undefined : rows.current.get(d.key);
    const list = el?.parentElement;
    if (d === null || !el || !list) return;
    const from = d.keys.indexOf(d.key);
    const scroller = list.closest<HTMLElement>(".overflow-y-auto");
    if (scroller && d.hasMoved) {
      const box = scroller.getBoundingClientRect();
      if (d.pointerY < box.top + EDGE && d.place > 0) scroller.scrollTop -= SCROLL_STEP;
      if (d.pointerY > box.bottom - EDGE && d.place < d.keys.length - 1)
        scroller.scrollTop += SCROLL_STEP;
    }
    // `offsetTop` is where the row is without its shift, as a fold above may still be shutting. It
    // counts from the list, which is positioned for that.
    const top = d.pointerY - d.grab - list.getBoundingClientRect().top;
    el.style.transform = `translateY(${String(top - el.offsetTop)}px)`;
    if (d.hasMoved)
      d.place = placeOf(
        d.keys.map(() => d.height),
        from,
        top - from * d.height,
      );
    d.keys.forEach((key, i) => {
      const other = rows.current.get(key);
      if (!other || key === d.key) return;
      const room = from < i && i <= d.place ? -1 : d.place <= i && i < from ? 1 : 0;
      other.style.transition = SLIDE;
      other.style.transform = room === 0 ? "" : `translateY(${String(room * d.height)}px)`;
    });
    d.frame = requestAnimationFrame(follow);
  };

  const cancel = () => {
    end(() => {
      slideInto(() => setLifted(null));
    });
  };
  // What the places were counted in has changed under the pointer: a tag came or went.
  const order = keys.join("\n");
  useEffect(() => {
    const d = drag.current;
    if (d === null || d.keys.join("\n") === order) return;
    end(() => {
      for (const el of rows.current.values()) el.style.transform = "";
      setLifted(null);
    });
  }, [order, end]);
  useEffect(() => () => end(() => undefined), [end]);

  return {
    lifted,
    /** For the element around a row, outside whatever folds it and would cut it off. */
    row: (key: string) => (el: HTMLElement | null) => {
      if (el) rows.current.set(key, el);
      else rows.current.delete(key);
    },
    grip: (key: string) => ({
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        const el = rows.current.get(key);
        const header = e.currentTarget.parentElement;
        if (e.button !== 0 || !el || !header) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        el.style.transition = "none";
        drag.current = {
          key,
          keys,
          grab: e.clientY - el.getBoundingClientRect().top,
          pointerY: e.clientY,
          takenAt: e.clientY,
          hasMoved: false,
          height: header.offsetHeight,
          place: keys.indexOf(key),
          frame: 0,
        };
        setLifted(key);
        onLift();
        drag.current.frame = requestAnimationFrame(follow);
      },
      onPointerMove: (e: PointerEvent) => {
        const d = drag.current;
        if (d === null) return;
        d.pointerY = e.clientY;
        d.hasMoved ||= Math.abs(e.clientY - d.takenAt) > MOVED;
      },
      onPointerUp: () => {
        end((d, from) => {
          slideInto(() => {
            setLifted(null);
            if (d.place !== from) onOrder(moved(d.keys, from, d.place));
          });
        });
      },
      onPointerCancel: cancel,
    }),
    /** One place up (-1) or down (1). */
    move: (key: string, by: -1 | 1) => {
      const from = keys.indexOf(key);
      if (from + by < 0 || from + by >= keys.length) return;
      slideInto(() => onOrder(moved(keys, from, from + by)));
    },
  };
}
