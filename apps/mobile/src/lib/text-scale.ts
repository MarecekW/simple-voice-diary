import { useWindowDimensions } from "react-native";

/**
 * How large the system draws text, for what has a size of its own around a text: 1 is normal,
 * and smaller text keeps the normal room.
 */
export const useTextScale = (): number => Math.max(1, useWindowDimensions().fontScale);
