import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.fn();
vi.mock("./ipc", () => ({ core: { api } }));
const { listed, result, serverApi } = await import("./server");

describe("calls to the server through the core", () => {
  beforeEach(() => {
    api.mockReset();
  });

  it("hands the core the method, the filled-in path and the body", async () => {
    api.mockResolvedValue({ status: 200, body: { user: { username: "alex" } } });
    const answer = await result(
      serverApi.PATCH("/api/v1/users/{id}", {
        params: { path: { id: "a b" } },
        body: { displayName: "Alex" },
      }),
    );
    expect(api).toHaveBeenCalledWith("PATCH", "/api/v1/users/a%20b", { displayName: "Alex" });
    expect(answer).toEqual({ ok: true, value: { user: { username: "alex" } } });
  });

  it("sends no body with a GET, and gives the error's code", async () => {
    api.mockResolvedValue({ status: 403, body: { code: "auth.forbidden" } });
    await expect(listed(serverApi.GET("/api/v1/users"))).rejects.toThrow("auth.forbidden");
    expect(api).toHaveBeenCalledWith("GET", "/api/v1/users", undefined);
  });

  it("takes an answer with no body, and no answer as a network failure", async () => {
    api.mockResolvedValue({ status: 204, body: null });
    expect(
      await result(serverApi.DELETE("/api/v1/devices/{id}", { params: { path: { id: "d" } } })),
    ).toEqual({ ok: true, value: undefined });
    api.mockResolvedValue(null);
    expect(await result(serverApi.GET("/api/v1/devices"))).toEqual({ ok: false, code: "network" });
  });
});
