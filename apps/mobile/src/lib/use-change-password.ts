import { useState } from "react";
import { useTranslation } from "react-i18next";

import { apiFor, attempt } from "~/lib/api";
import type { Session } from "~/lib/session";
import { reason, toast } from "~/lib/toast";

/**
 * The two password fields and their submission, for the screens that change the account's
 * password. Each screen says what a wrong current password is called and what follows.
 */
export function useChangePassword(
  session: Session | null,
  outcome: {
    wrongPassword: string;
    onChanged: () => void;
    /** The server no longer knows this device; unset, it is said as any other failure. */
    onSignedOut?: () => void;
  },
) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(): Promise<void> {
    if (session === null) return;
    setBusy(true);
    const result = await attempt((signal) =>
      apiFor(session.serverUrl).POST("/api/v1/auth/change-password", {
        body: { currentPassword: current, newPassword: next },
        signal,
      }),
    );
    setBusy(false);
    if (result.ok) {
      outcome.onChanged();
      return;
    }
    if (result.code === "auth.required" && outcome.onSignedOut !== undefined) {
      outcome.onSignedOut();
      return;
    }
    toast.error(
      t("failed.password"),
      reason(result.code, {
        "auth.wrong_password": outcome.wrongPassword,
        "request.invalid": t("password.tooShort"),
      }),
    );
  }

  return {
    current,
    setCurrent,
    next,
    setNext,
    busy,
    ready: current !== "" && next !== "",
    submit,
  };
}
