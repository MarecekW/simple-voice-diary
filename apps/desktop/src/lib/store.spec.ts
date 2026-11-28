import { describe, expect, it } from "vitest";

import { createStore, shallowEqual } from "./store";

describe("shallowEqual", () => {
  it("sees two objects with the same items as equal, and a changed item as a change", () => {
    expect(shallowEqual({ word: "a", lamp: "b" }, { word: "a", lamp: "b" })).toBe(true);
    expect(shallowEqual({ word: "a" }, { word: "b" })).toBe(false);
    expect(shallowEqual([1, 2], [1, 2])).toBe(true);
    expect(shallowEqual({ a: {} }, { a: {} })).toBe(false);
  });
});

describe("createStore", () => {
  it("tells its listeners of a change, and not of the same value again", () => {
    const store = createStore(1);
    let told = 0;
    store.subscribe(() => (told += 1));
    store.set(2);
    store.set(2);
    store.set((n) => n + 1);
    expect(store.get()).toBe(3);
    expect(told).toBe(2);
  });
});
