import createClient, { type Client } from "openapi-fetch";
import type { paths } from "./generated/schema";

export type { components, paths } from "./generated/schema";

export type ApiClient = Client<paths>;

export type ApiClientOptions = {
  /** Server origin, e.g. `https://diary.example.com`. Paths in the contract include `/api/v1`. */
  baseUrl: string;
  /** Sent as `X-Client-Version`; the server answers 426 when it is too old. */
  clientVersion: string;
  /** Returns the device token, or undefined when signed out. Called for every request. */
  getToken?: () => string | undefined | Promise<string | undefined>;
  /** Replaces the global `fetch`, for tests and for platforms that need their own. */
  fetch?: typeof globalThis.fetch;
};

/** A typed client for the server's OpenAPI contract. All types come from `spec/api/openapi.json`. */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const client = createClient<paths>({ baseUrl: options.baseUrl, fetch: options.fetch });
  client.use({
    async onRequest({ request }) {
      request.headers.set("X-Client-Version", options.clientVersion);
      const token = await options.getToken?.();
      if (token !== undefined) request.headers.set("Authorization", `Bearer ${token}`);
      return request;
    },
  });
  return client;
}
