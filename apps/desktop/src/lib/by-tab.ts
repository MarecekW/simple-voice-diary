// Whether Tab is what brought the keyboard to where it is. Not `:focus-visible`: Chromium says that
// of a button clicked with the mouse too, from the next key on, and Space would press it again
// instead of playing. The outline (`styles.css`) follows the same mark.
const page = () => document.documentElement;

export const isByTab = (): boolean => page().hasAttribute("data-by-tab");
export const endByTab = (): void => void page().toggleAttribute("data-by-tab", false);

/** In every window that has keys to reach. */
export function markTab(): void {
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Tab") page().toggleAttribute("data-by-tab", true);
    },
    { capture: true },
  );
  window.addEventListener("mousedown", endByTab, { capture: true });
}
