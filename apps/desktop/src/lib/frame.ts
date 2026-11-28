import { useEffect, useRef } from "react";

/** Calls `draw` on every frame while `active`, and once after each render. */
export function useFrame(draw: () => void, active: boolean) {
  const latest = useRef(draw);
  useEffect(() => {
    latest.current = draw;
    draw();
  });
  useEffect(() => {
    latest.current();
    if (!active) return;
    let frame = requestAnimationFrame(function tick() {
      latest.current();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);
}
