// The server's own lists and changes (devices, users, the server's state), asked through the
// core as the signed-in account. The generated client types every path, parameter, body and
// answer; its requests are handed to the core, which sends them with the session's token.
import { type components, createApiClient } from "@repo/api-client";

import type { HttpMethod } from "../generated/HttpMethod";
import { core } from "./ipc";

export type Schemas = components["schemas"];

/** The client's request, sent by the core; no answer at all is a network failure. */
async function throughCore(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const text = await request.text();
  const answer = await core.api(
    request.method as HttpMethod,
    url.pathname + url.search,
    text === "" ? undefined : JSON.parse(text),
  );
  if (answer === null) throw new TypeError("network");
  return new Response(answer.body === null ? null : JSON.stringify(answer.body), {
    status: answer.status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Only the method, the path and the body reach the core, which sets the server's address,
 * the version and the token itself: the address and the version here are never sent.
 */
export const serverApi = createApiClient({
  baseUrl: "http://core",
  clientVersion: "",
  fetch: (input, init) => throughCore(new Request(input, init)),
});

/** What came back: the body, or the error's code ("network" when there was no answer). */
export type Result<T> = { ok: true; value: T } | { ok: false; code: string };

type Sent<T> = Promise<{ data?: T; error?: unknown; response: Response }>;

export async function result<T>(sent: Sent<T>): Promise<Result<T>> {
  try {
    const { data, error, response } = await sent;
    if (response.ok) return { ok: true, value: data as T };
    const code = (error as { code?: unknown } | undefined)?.code;
    return { ok: false, code: typeof code === "string" ? code : "internal" };
  } catch {
    return { ok: false, code: "network" };
  }
}

/** A list a page shows: the body, or a failure for the query to hold as its error. */
export async function listed<T>(sent: Sent<T>): Promise<T> {
  const answer = await result(sent);
  if (!answer.ok) throw new Error(answer.code);
  return answer.value;
}
