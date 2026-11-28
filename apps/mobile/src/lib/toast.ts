// A press whose action failed is answered by a toast from the top of the screen. Only that:
// state stays in the deck's display and the sync lamp, and a press that worked keeps its
// answer where it was pressed.
import i18n from "i18next";
import Toast from "react-native-toast-message";

import { refused } from "~/lib/haptics";

const SHOWN_MS = 4000;

export const toast = {
  /** What failed, in a few words, and why, in a sentence. Felt as well as seen. */
  error(title: string, message?: string): void {
    refused();
    Toast.show({ type: "error", text1: title, text2: message, visibilityTime: SHOWN_MS });
  },
};

/** The sentence for a server's error code: the caller's own first, then the ones every call can meet. */
export function reason(code: string, own: Record<string, string> = {}): string {
  const common: Record<string, string> = {
    network: i18n.t("errors.network"),
    rate_limited: i18n.t("signIn.rateLimited"),
  };
  return own[code] ?? common[code] ?? i18n.t("errors.generic");
}
