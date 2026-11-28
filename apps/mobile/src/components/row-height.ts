import { createContext } from "react";
import type { SharedValue } from "react-native-reanimated";

/**
 * The height a timeline row has right now, while it is being animated. What is drawn
 * inside a row relative to its height (the playhead) reads this on the UI thread, so it
 * stays inside the card while the card grows or shrinks.
 */
export const RowHeight = createContext<SharedValue<number> | undefined>(undefined);
