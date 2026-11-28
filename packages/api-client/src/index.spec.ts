import { describe, expect, it } from "vitest";
import { createApiClient } from "./index";

function fakeFetch(body: unknown) {
  const seen: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    seen.push(input as Request);
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  };
  return { fetch, seen };
}

describe("createApiClient", () => {
  it("calls a typed endpoint and returns typed data", async () => {
    const { fetch, seen } = fakeFetch({
      status: "ok",
      version: "0.1.0",
      apiVersion: "v1",
      minClientVersion: "0.1.0",
    });
    const api = createApiClient({ baseUrl: "http://diary.test", clientVersion: "0.1.0", fetch });

    const { data, error } = await api.GET("/healthz");

    expect(error).toBeUndefined();
    // `data` is typed from the contract: this line fails to compile if the field is renamed.
    expect(data?.minClientVersion).toBe("0.1.0");
    expect(seen[0]?.url).toBe("http://diary.test/healthz");
  });

  it("sends the client version always and the token only when there is one", async () => {
    const { fetch, seen } = fakeFetch({});
    let token: string | undefined = undefined;
    const api = createApiClient({
      baseUrl: "http://diary.test",
      clientVersion: "1.2.3",
      getToken: () => token,
      fetch,
    });

    await api.GET("/healthz");
    token = "abc";
    await api.GET("/healthz");

    expect(seen[0]?.headers.get("X-Client-Version")).toBe("1.2.3");
    expect(seen[0]?.headers.get("Authorization")).toBeNull();
    expect(seen[1]?.headers.get("Authorization")).toBe("Bearer abc");
  });
});
