// The panel is as large as what it shows: its window follows it.
import { LogicalSize } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";

export function fitWindow(element: HTMLElement | null): () => void {
  if (!element) return () => undefined;
  const window = getCurrentWindow();
  const observer = new ResizeObserver(() => {
    void window.setSize(new LogicalSize(element.offsetWidth, element.offsetHeight));
  });
  observer.observe(element);
  return () => {
    observer.disconnect();
  };
}
