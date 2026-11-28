// The transport sends a request only with the token of the account it belongs to.
import { NetworkError } from "@repo/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-constants", () => ({ default: { expoConfig: { version: "0.1.0" } } }));
vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItem: () => null,
  setItem: () => undefined,
  deleteItemAsync: async () => undefined,
}));
const { upload } = vi.hoisted(() => ({
  upload: vi.fn(async () => ({ status: 204, body: "" })),
}));
vi.mock("~/lib/engine/audio-files", () => ({ captureFile: () => ({ upload }) }));

const { setSession } = await import("~/lib/session");
const { transport } = await import("./transport");

const SESSION = {
  serverUrl: "https://diary.example.com",
  instanceId: "inst",
  token: "token-a",
  userId: "a",
  username: "a",
  displayName: "A",
  role: "member" as const,
  mustChangePassword: false,
};
const request = { method: "GET" as const, path: "/api/v1/sync/changes" };

describe("the phone's transport", () => {
  const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
  beforeEach(() => {
    vi.stubGlobal("fetch", fetch);
    fetch.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setSession(null);
  });

  it("sends with the token of the account signed in", async () => {
    setSession(SESSION);
    await expect(transport.send(request, "inst_a")).resolves.toEqual({ status: 200, body: {} });
    expect(fetch).toHaveBeenCalledWith(
      "https://diary.example.com/api/v1/sync/changes",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer token-a" }) as unknown,
      }),
    );
  });

  it("puts a recording up with no time limit on the whole upload", async () => {
    setSession(SESSION);
    const put = {
      method: "PUT" as const,
      path: "/api/v1/entries/e1/audio",
      file: { entryId: "e1" },
    };
    await expect(transport.send(put, "inst_a")).resolves.toEqual({ status: 204, body: undefined });
    expect(upload).toHaveBeenCalledWith(
      "https://diary.example.com/api/v1/entries/e1/audio",
      expect.not.objectContaining({ signal: expect.anything() as unknown }),
    );
  });

  it("sends nothing for an account that is not the one signed in", async () => {
    setSession({ ...SESSION, userId: "b", token: "token-b" });
    await expect(transport.send(request, "inst_a")).rejects.toBeInstanceOf(NetworkError);
    setSession(null);
    await expect(transport.send(request, "inst_a")).rejects.toBeInstanceOf(NetworkError);
    expect(fetch).not.toHaveBeenCalled();
  });
});
