import { NetworkError, type SyncRequest, type SyncResponse, type SyncTransport } from "@repo/core";

import { CLIENT_VERSION } from "~/lib/api";
import { captureFile } from "~/lib/engine/audio-files";
import { databaseKey, getSession } from "~/lib/session";
import { REQUEST_MS, withTimeLimit } from "~/lib/timeout";

const parse = (text: string): unknown => {
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // a proxy's HTML error page, for example
  }
};

/** The engine's HTTP transport on the phone. Audio is streamed from its file, never read into memory. */
export const transport: SyncTransport = {
  async send(request: SyncRequest, account: string): Promise<SyncResponse> {
    // Sent only with the token of the account the request belongs to: after a sign-out, or a
    // sign-in as somebody else meanwhile, it is not sent at all.
    const session = getSession();
    if (session === null || databaseKey(session) !== account)
      throw new NetworkError("not signed in as this account");
    const query = new URLSearchParams(request.query ?? {}).toString();
    const url = `${session.serverUrl}${request.path}${query === "" ? "" : `?${query}`}`;
    const headers: Record<string, string> = {
      "X-Client-Version": CLIENT_VERSION,
      Authorization: `Bearer ${session.token}`,
      ...request.headers,
    };
    try {
      if (request.file !== undefined) {
        const file = captureFile(request.file.entryId);
        // No limit on the whole upload: an hour of audio is slow on a poor uplink, and a retry
        // starts from the first byte. A connection gone quiet is ended by the platform's own
        // read timeout (OkHttp, URLSession).
        const result = await file.upload(url, { httpMethod: "PUT", headers });
        return { status: result.status, body: parse(result.body) };
      }
      if (request.body !== undefined) headers["Content-Type"] = "application/json";
      return await withTimeLimit(REQUEST_MS, async (signal) => {
        const res = await fetch(url, {
          method: request.method,
          headers,
          body: request.body === undefined ? undefined : JSON.stringify(request.body),
          signal,
        });
        return { status: res.status, body: parse(await res.text()) };
      });
    } catch (error) {
      throw new NetworkError(error instanceof Error ? error.message : "network error");
    }
  },
};
