// A value many views read and few change, without a library: React's external store.
import { useCallback, useRef, useSyncExternalStore } from "react";

export interface Store<T> {
  get: () => T;
  set: (next: T | ((previous: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      const resolved = typeof next === "function" ? (next as (previous: T) => T)(value) : next;
      if (Object.is(resolved, value)) return;
      value = resolved;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Two values that would draw the same: identical, or plain objects or arrays whose items are. */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) =>
    Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

/**
 * A part of a store's value. A selection that builds a new object each time (a word and a
 * colour) is kept while it is shallowly equal, so React does not see a change that is none.
 */
export function useStore<T, S = T>(
  store: Store<T>,
  select: (value: T) => S = (v) => v as never,
): S {
  const last = useRef<{ value: S } | null>(null);
  const snapshot = useCallback(() => {
    const next = select(store.get());
    if (last.current && shallowEqual(last.current.value, next)) return last.current.value;
    last.current = { value: next };
    return next;
  }, [store, select]);
  return useSyncExternalStore(store.subscribe, snapshot);
}
