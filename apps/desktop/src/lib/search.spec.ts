import { NO_SEARCH } from "@repo/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppState } from "../generated/AppState";
import type { Entry } from "../generated/Entry";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
const { appState, queryClient } = await import("./app-state");
const { chrome, chromeActions } = await import("./chrome");
const { press } = await import("./keys");
const { foundNow, foundToPlay, searchActions } = await import("./search");
const { ui, uiActions } = await import("./ui");

const entry = (id: string, day: string, tags: string[], extra: Partial<Entry> = {}): Entry => ({
  id,
  pinnedAt: `${day}T08:00:00.000Z`,
  pinnedTz: "UTC",
  recordedAt: `${day}T08:00:00.000Z`,
  recordedTz: "UTC",
  title: id,
  note: null,
  tags,
  deletedAt: null,
  audioStatus: "ready",
  version: 1,
  ...extra,
});
const entries = [
  entry("monday", "2026-12-21", ["walk"]),
  entry("tuesday", "2026-12-22", ["work"]),
  entry("wednesday", "2026-12-23", ["walk"]),
];
const read = (list: Entry[]) =>
  queryClient.setQueryData(["diary"], {
    entries: list,
    tags: [{ name: "walk", displayName: "Walk", color: null }],
    audio: [],
    outbox: [],
    serverAudio: {},
  });
const state = (over: object) =>
  appState.set({
    account: { mustChangePassword: false },
    recording: null,
    starting: false,
    ...over,
  } as unknown as AppState);
const walk = { ...NO_SEARCH, tags: ["walk"] };
const ids = () => foundNow()?.map((e) => e.id);

state({});
read(entries);
afterEach(() => {
  uiActions.reset();
  state({});
  read(entries);
});

describe("looking for entries", () => {
  it("finds nothing in particular until something is asked for, and only in the diary", () => {
    expect(foundNow()).toBeNull();
    searchActions.look(walk);
    expect(ids()).toEqual(["monday", "wednesday"]);
    uiActions.go("trash");
    expect(foundNow()).toBeNull();
    uiActions.go("diary");
    expect(ids()).toEqual(["monday", "wednesday"]);
  });

  it("plays what was found, oldest first, under what was asked for", () => {
    expect(foundToPlay()).toBeNull();
    searchActions.look({ ...walk, text: "day" });
    expect(foundToPlay()).toEqual({ ids: ["monday", "wednesday"], source: 'Walk + "day"' });
    expect(foundToPlay("wednesday")?.ids).toEqual(["wednesday"]);
  });

  it("walks through what was found with the arrows", () => {
    searchActions.look(walk);
    press("down");
    expect(ui.get().selection).toBe("wednesday");
    press("down");
    expect(ui.get().selection).toBe("monday");
  });

  it("lets go of an entry that is not among what is found", () => {
    uiActions.inspect("tuesday");
    searchActions.look(walk);
    expect(ui.get()).toMatchObject({ selection: null, inspected: null });
  });

  it("keeps the entry being edited although it no longer matches", () => {
    searchActions.look(walk);
    uiActions.inspect("monday");
    read(entries.map((e) => (e.id === "monday" ? { ...e, tags: [] } : e)));
    expect(ids()).toEqual(["monday", "wednesday"]);
    uiActions.inspect(null);
    expect(ids()).toEqual(["wednesday"]);
  });

  it("is closed by a recording, and not to be opened during one", () => {
    searchActions.look(walk);
    searchActions.close();
    expect(ui.get().search).toBe(NO_SEARCH);
    state({ starting: true });
    searchActions.open();
    searchActions.look(walk);
    expect(chrome.get().isSearchDropped).toBe(false);
    expect(foundNow()).toBeNull();
  });

  it("opens from another place, and Escape first takes the tags away", () => {
    uiActions.go("settings");
    searchActions.open();
    expect(ui.get().place).toBe("diary");
    expect(chrome.get().isSearchDropped).toBe(true);
    expect(chromeActions.closeFront()).toBe(true);
    expect(chrome.get().isSearchDropped).toBe(false);
    expect(chromeActions.closeFront()).toBe(false);
  });
});
