import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The theme's own text sizes. Without being told, the merge takes `text-title` for a colour
// and throws away the `text-ink` before it: the text then has no colour of its own, which
// reads as black, and nobody sees it until the phone is in the dark theme.
const merge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["caption", "body", "title", "display"] }] } },
});

export const cn = (...inputs: ClassValue[]): string => merge(clsx(inputs));
