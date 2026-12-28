import { createApiClient, type ApiClient } from "@repo/api-client";
import Constants from "expo-constants";

import { getSession } from "~/lib/session";
import { REQUEST_MS, withTimeLimit } from "~/lib/timeout";

export const CLIENT_VERSION = Constants.expoConfig?.version ?? "0.0.0";

/** A typed client for a server. Uses the signed-in device's token when there is one for that server. */
export function apiFor(serverUrl: string): ApiClient {
  return createApiClient({
    baseUrl: serverUrl,
    clientVersion: CLIENT_VERSION,
    getToken: () => {
      const session = getSession();
      return session !== null && session.serverUrl === serverUrl ? session.token : undefined;
    },
  });
}

export type ApiFailure = { code: string; status: number };

/** The error code of a failed call, or "network" when no answer arrived in time. */
export async function attempt<T>(
  call: (signal: AbortSignal) => Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<{ ok: true; data: T } | ({ ok: false } & ApiFailure)> {
  try {
    const { data, error, response } = await withTimeLimit(REQUEST_MS, call);
    if (response.ok) return { ok: true, data: data as T };
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : "internal";
    return { ok: false, code, status: response.status };
  } catch {
    return { ok: false, code: "network", status: 0 };
  }
}
