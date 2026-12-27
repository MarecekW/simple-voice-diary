/** A part of the window's own chrome: dragging it moves the window. */
export const dragRegion = { "data-tauri-drag-region": true } as const;

/** A press here is taken by the window's drag: after it no click, and often no release, is told. */
export const isDragRegion = (target: EventTarget | null): boolean =>
  target instanceof Element && target.hasAttribute("data-tauri-drag-region");
