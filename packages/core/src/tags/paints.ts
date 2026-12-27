// Colours picked for tags and not yet back from the server. A pick is shown at once and stays
// until a sync begun after the server took it has brought the tags again; one it refused goes back.

export type Paints<C> = ReadonlyMap<string, C>;

/** One finished sync: when it began, and whether it got through. */
export type FinishedSync = { at: number; ok: boolean };

export function createPaints<C>({
  send,
  synced,
}: {
  /** Asks the server; false when it did not take the colour (and the user has been told). */
  send: (name: string, color: C) => Promise<boolean>;
  /** Resolves once a sync begun after this call has got through and what it brought is read. */
  synced: () => Promise<void>;
}) {
  let shown: Paints<C> = new Map();
  /** The newest pick of each tag, so that an older one's answer changes nothing. */
  const newest = new Map<string, { color: C }>();
  const sending = new Set<string>();
  const listeners = new Set<() => void>();

  const show = (change: (next: Map<string, C>) => void): void => {
    const next = new Map(shown);
    change(next);
    shown = next;
    for (const listener of listeners) listener();
  };
  const letGo = (name: string, pick: { color: C }): void => {
    if (newest.get(name) !== pick) return;
    newest.delete(name);
    show((next) => next.delete(name));
  };
  /** One request at a time for a tag, or the server could take two picks the wrong way round. */
  const work = async (name: string): Promise<void> => {
    if (sending.has(name)) return;
    sending.add(name);
    let pick = newest.get(name);
    let taken = false;
    try {
      while (pick !== undefined) {
        taken = await send(name, pick.color).catch(() => false);
        const latest = newest.get(name);
        if (latest === pick) break;
        pick = latest;
      }
    } finally {
      sending.delete(name);
    }
    if (pick === undefined) return;
    if (taken) await synced();
    letGo(name, pick);
  };

  return {
    /** The colours to show in place of the stored ones; a new map at every change. */
    now: () => shown,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    paint: (name: string, color: C): Promise<void> => {
      newest.set(name, { color });
      show((next) => next.set(name, color));
      return work(name);
    },
  };
}

/** Resolves once `runs` has a sync begun at `since` or later; `through`: one that got through. */
export function syncSince(
  since: number,
  through: boolean,
  runs: () => readonly FinishedSync[],
  subscribe: (listener: () => void) => () => void,
): Promise<void> {
  return new Promise((resolve) => {
    const there = (): boolean => runs().some((run) => run.at >= since && (run.ok || !through));
    if (there()) {
      resolve();
      return;
    }
    const stop = subscribe(() => {
      if (!there()) return;
      stop();
      resolve();
    });
  });
}
