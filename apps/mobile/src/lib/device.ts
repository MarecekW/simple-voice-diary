import type { components } from "@repo/api-client";
import { Platform } from "react-native";

/** Which kind of device this is, as the server's device list names it. */
export const devicePlatform = (): components["schemas"]["DeviceDto"]["platform"] =>
  Platform.OS === "ios" ? "ios" : "android";

/**
 * A name for this device in the user's device list, e.g. "Google Pixel 8" or "iPad".
 * iOS gives apps only the kind of device, not the name its owner gave it.
 */
export function deviceName(): string {
  if (Platform.OS === "ios") {
    const { interfaceIdiom } = Platform.constants as { interfaceIdiom?: string };
    return interfaceIdiom === "pad" ? "iPad" : "iPhone";
  }
  const constants = Platform.constants as { Brand?: string; Model?: string };
  const name = [constants.Brand, constants.Model]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
  return name === "" ? "Android phone" : name;
}
