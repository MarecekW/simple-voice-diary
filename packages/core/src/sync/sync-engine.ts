// The TypeScript sync engine. Everything it knows about the server is in the conformance
// vectors; change a rule there first.
import {
  NetworkError,
  type SyncEngine,
  type SyncEngineDeps,
  type SyncProblem,
  type SyncRequest,
  type SyncResponse,
} from "./engine";
import { Store, type OutboxRow } from "./store";
import { normalizeTagName, tagDisplayName } from "./tag-names";
import type { LocalAction, LocalState } from "./vector";

type Json = Record<string, unknown>;
type Outcome = "ok" | "retry" | "stop" | "entryDeleted" | "refused" | "resync" | "audioConflict";

const API = "/api/v1";
const PAGE = "500";
/** Fields a client may change after an entry exists. recordedAt/recordedTz are set once, at creation. */
const EDITABLE = ["pinnedAt", "pinnedTz", "title", "note"] as const;
const COLUMN = {
  pinnedAt: "pinned_at",
  pinnedTz: "pinned_tz",
  title: "title",
  note: "note",
} as const;

const stringOr = (value: unknown): string => (typeof value === "string" ? value : "");
const errorCode = (res: SyncResponse): string => stringOr((res.body as Json | undefined)?.code);

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  const stores = new Map<string, Store>();
  let user = "";
  /** Network operations run one after another; local actions never wait for them. */
  let network: Promise<unknown> = Promise.resolve();

  const open = (key: string): Store => {
    let s = stores.get(key);
    if (s === undefined) {
      s = new Store(deps.openStore(key));
      stores.set(key, s);
    }
    return s;
  };
  const store = (): Store => open(user);
  const write = <T>(fn: (s: Store) => T): T => {
    const s = store();
    const result = s.db.transaction(() => fn(s));
    deps.onChange?.();
    return result;
  };
  /**
   * Writes into the store a network operation began with, never into the one signed in now.
   * An answer that arrives after the account changed is dropped before anything is written
   * (`stillOwner`); the item stays sent and goes again, with the same mutation id, the next
   * time that account syncs.
   */
  const writeTo = <T>(s: Store, fn: (s: Store) => T): T => {
    const result = s.db.transaction(() => fn(s));
    deps.onChange?.();
    return result;
  };
  /** Whether the account a network operation began with is still the one signed in. */
  const stillOwner = (s: Store): boolean => store() === s;
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = network.then(fn, fn);
    network = next.catch(() => undefined);
    return next;
  };
  /** Sends for one account: a network operation keeps the account it began with. */
  const send = async (account: string, request: SyncRequest): Promise<SyncResponse | undefined> => {
    try {
      return await deps.transport.send(request, account);
    } catch (error) {
      if (error instanceof NetworkError) return undefined;
      throw error;
    }
  };

  /** The last answer that was not a success, for the sync page: when, the status, the code. */
  let problem: SyncProblem | undefined;

  /** What a response means for the item that caused it. */
  function classify(s: Store, res: SyncResponse | undefined): Outcome {
    if (res === undefined) {
      problem = { at: deps.now(), status: 0, code: "network" };
      return "retry";
    }
    if (res.status >= 200 && res.status < 300) return "ok";
    const code = errorCode(res);
    problem = {
      at: deps.now(),
      status: res.status,
      code: code === "" ? "not-from-the-server" : code,
    };
    // Without the server's own code, the answer is not the server's: a reverse proxy's limit,
    // a captive portal's page, a basic-auth 401. Sending again later can help; nothing is
    // refused for good and nobody is signed out (vector proxy-error-is-retried).
    if (code === "") return "retry";
    if (res.status === 401) {
      s.db.transaction(() => s.setKv("auth", "signedOut"));
      return "stop";
    }
    if (res.status === 403 && code === "auth.password_change_required") {
      s.db.transaction(() => s.setKv("auth", "passwordChangeRequired"));
      return "stop";
    }
    if (res.status === 426) {
      s.db.transaction(() => s.setKv("auth", "outdated"));
      return "stop";
    }
    if (res.status === 409 && code === "sync.resync") return "resync";
    if (res.status === 409 && code === "entry.deleted") return "entryDeleted";
    if (res.status === 409 && code === "audio.exists") return "audioConflict";
    if (res.status === 400 && code === "request.aborted") return "retry";
    if (res.status === 429 || res.status === 507 || res.status >= 500) return "retry";
    // 400, 404, 413, 415, 422 and any other 4xx: sending it again cannot help.
    return "refused";
  }

  /** Writes a server snapshot, then puts the entry's pending local changes back on top. */
  function applyServerEntry(s: Store, snapshot: Json): void {
    s.putEntry(snapshot);
    reapplyPending(s, String(snapshot.id));
  }
  function reapplyPending(s: Store, entryId: string): void {
    for (const item of s.outboxFor(entryId)) {
      if (item.op === "delete")
        s.updateEntry(entryId, { deleted_at: item.deletedAt ?? deps.now() });
      else if (item.op === "restore") s.updateEntry(entryId, { deleted_at: null });
      else {
        applyFields(s, entryId, item.fields ?? {});
        for (const raw of item.tagsAdd ?? []) s.addEntryTag(entryId, normalizeTagName(raw));
        for (const name of item.tagsRemove ?? []) s.removeEntryTag(entryId, name);
        if (item.tagsOrder !== undefined) s.orderEntryTags(entryId, item.tagsOrder);
      }
    }
  }
  function applyFields(s: Store, entryId: string, fields: Json): void {
    const set: Record<string, string | null> = {};
    for (const key of EDITABLE) {
      if (fields[key] !== undefined) set[COLUMN[key]] = fields[key] as string | null;
    }
    s.updateEntry(entryId, set);
  }

  // ---------------------------------------------------------------- local actions

  /** The entry's newest outbox item, if it can still be changed (never sent, not parked). */
  const openItem = (s: Store, entryId: string): OutboxRow | undefined => {
    const last = s.outboxFor(entryId).at(-1);
    return last !== undefined && !last.sent && last.parked !== true ? last : undefined;
  };

  function applyAction(s: Store, action: LocalAction): void {
    switch (action.action) {
      case "createEntry": {
        const { tags = [], ...fields } = action.entry;
        const { id, ...clientFields } = fields;
        s.putEntry({
          ...fields,
          title: fields.title ?? null,
          note: fields.note ?? null,
          deletedAt: null,
          audioStatus: "awaiting_upload",
          version: 0,
          tags: [],
        });
        const tagsAdd = addTags(s, id, tags);
        s.addOutbox({
          mutationId: deps.nextMutationId(),
          op: "put",
          entryId: id,
          fields: clientFields,
          tagsAdd,
          sent: false,
        });
        return;
      }
      case "editEntry": {
        const fields = Object.fromEntries(
          EDITABLE.filter((k) => action.fields?.[k] !== undefined).map((k) => [
            k,
            action.fields?.[k],
          ]),
        );
        applyFields(s, action.id, fields);
        const added = addTags(s, action.id, action.tagsAdd ?? []);
        const removed = (action.tagsRemove ?? []).map(normalizeTagName);
        for (const name of removed) s.removeEntryTag(action.id, name);
        const reordered =
          action.tagsOrder !== undefined &&
          s.orderEntryTags(action.id, action.tagsOrder.map(normalizeTagName));

        const open = openItem(s, action.id);
        const target = open?.op === "put" ? open : undefined;
        // Last operation on a tag wins: an add followed by a remove stays a remove.
        const adds = new Map((target?.tagsAdd ?? []).map((raw) => [normalizeTagName(raw), raw]));
        const removes = new Set(target?.tagsRemove ?? []);
        // A tag taken off and put back stands last here, but would keep its place on the server:
        // the order goes with it. And an order that waits is kept as it is seen now, or it would
        // put a tag added since where an older one of that name stood.
        const sendOrder =
          reordered ||
          target?.tagsOrder !== undefined ||
          added.some((raw) => removes.has(normalizeTagName(raw)));
        const tagsOrder = sendOrder ? s.entryTags(action.id) : undefined;
        for (const raw of added) {
          adds.set(normalizeTagName(raw), raw);
          removes.delete(normalizeTagName(raw));
        }
        for (const name of removed) {
          adds.delete(name);
          removes.add(name);
        }
        const merged = { ...(target?.fields ?? {}), ...fields };
        if (target !== undefined)
          s.updateOutboxContent(target.seq, merged, [...adds.values()], [...removes], tagsOrder);
        else if (Object.keys(merged).length > 0 || adds.size > 0 || removes.size > 0 || sendOrder) {
          s.addOutbox({
            mutationId: deps.nextMutationId(),
            op: "put",
            entryId: action.id,
            fields: merged,
            tagsAdd: [...adds.values()],
            tagsRemove: [...removes],
            tagsOrder,
            sent: false,
          });
        }
        return;
      }
      case "deleteEntry":
      case "restoreEntry": {
        const deleting = action.action === "deleteEntry";
        const now = deps.now();
        s.updateEntry(action.id, { deleted_at: deleting ? now : null });
        const open = openItem(s, action.id);
        // An unsent delete and an unsent restore cancel each other. Nothing else is touched.
        if (open !== undefined && open.op === (deleting ? "restore" : "delete"))
          s.removeOutbox(open.seq);
        else
          s.addOutbox({
            mutationId: deps.nextMutationId(),
            op: deleting ? "delete" : "restore",
            entryId: action.id,
            sent: false,
            deletedAt: deleting ? now : null,
          });
        return;
      }
      case "audioRecorded":
        s.putAudio({
          entryId: action.entryId,
          sha256: action.sha256,
          durationMs: action.durationMs,
          state: "pending",
        });
        return;
      case "signIn":
        return; // handled by the caller: it switches stores
      case "resendRefused":
        // Sent again as they were: the same mutation ids, so the server applies each once.
        s.db.run("update outbox set parked = 0, sent = 0 where parked = 1");
        s.db.run("update audio set state = 'pending' where state = 'conflict'");
        return;
    }
  }

  /** Adds tags to an entry locally and returns their display forms for the outbox. */
  function addTags(s: Store, entryId: string, raws: string[]): string[] {
    const display: string[] = [];
    for (const raw of raws) {
      const name = normalizeTagName(raw);
      if (name === "") continue;
      s.addEntryTag(entryId, name);
      // A tag the device has not seen from the server yet gets a provisional row.
      if (s.tag(name) === undefined)
        s.putTag({ name, displayName: tagDisplayName(raw), color: null });
      display.push(tagDisplayName(raw));
    }
    return display;
  }

  // ---------------------------------------------------------------- push

  function requestFor(item: OutboxRow): SyncRequest {
    const path = `${API}/entries/${item.entryId}`;
    if (item.op === "delete")
      return { method: "DELETE", path, query: { mutationId: item.mutationId } };
    if (item.op === "restore")
      return { method: "POST", path: `${path}/restore`, body: { mutationId: item.mutationId } };
    const body: Json = { mutationId: item.mutationId };
    if (item.fields !== undefined) body.fields = item.fields;
    if (item.tagsAdd !== undefined) body.tagsAdd = item.tagsAdd;
    if (item.tagsRemove !== undefined) body.tagsRemove = item.tagsRemove;
    if (item.tagsOrder !== undefined) body.tagsOrder = item.tagsOrder;
    return { method: "PUT", path, body };
  }

  /** Returns false when the cycle must stop (no network, signed out, …). */
  async function pushNow(): Promise<boolean> {
    const account = user;
    const s = store();
    if (s.auth() !== "signedIn") return false;
    const queue = s.outbox();
    // An entry with a parked item sends nothing more until the user deals with it.
    const blocked = new Set(queue.filter((i) => i.parked === true).map((i) => i.entryId));
    for (const { seq } of queue) {
      // Read again: an earlier answer may have removed or parked it.
      const item = s.outboxItem(seq);
      if (item === undefined || item.parked === true || blocked.has(item.entryId)) continue;
      // Marked sent BEFORE sending: an edit made while this request is in flight becomes a new item.
      writeTo(s, (w) => w.markSent(item.seq));
      const res = await send(account, requestFor(item));
      if (!stillOwner(s)) return false;
      const outcome = classify(s, res);
      if (outcome === "ok") {
        writeTo(s, (w) => {
          w.removeOutbox(item.seq);
          const entry = (res?.body as Json | undefined)?.entry as Json | undefined;
          if (entry !== undefined) applyServerEntry(w, entry);
        });
      } else if (outcome === "entryDeleted") {
        // Drop the refused change. For an edit, also the entry's other pending edits. The
        // local entry, its audio and any pending restore stay: only a purge removes those.
        writeTo(s, (w) => {
          for (const other of w.outboxFor(item.entryId)) {
            if (other.seq === item.seq || (item.op === "put" && other.op === "put"))
              w.removeOutbox(other.seq);
          }
        });
      } else if (outcome === "refused" || outcome === "audioConflict" || outcome === "resync") {
        writeTo(s, (w) => w.park(item.seq));
        blocked.add(item.entryId);
      } else {
        deps.onChange?.();
        return false; // "retry" or "stop": the item stays, marked sent
      }
    }
    return true;
  }

  // ---------------------------------------------------------------- pull

  /** Applies one pulled change; tells which entry it brought or removed. */
  function applyChange(
    s: Store,
    change: Json,
  ): { upserted: string } | { purged: string } | undefined {
    const kind = String(change.kind);
    if (kind === "entry.upsert") {
      applyServerEntry(s, change.data as Json);
      return { upserted: String((change.data as Json).id) };
    }
    if (kind === "entry.delete") {
      // A purge: the only thing that removes an entry, its pending changes and its audio.
      s.deleteEntry(String(change.id));
      return { purged: String(change.id) };
    } else if (kind === "tag.upsert") {
      const tag = change.data as { name: string; displayName: string; color: string | null };
      s.putTag({ name: tag.name, displayName: tag.displayName, color: tag.color });
    } else if (kind === "tag.delete") {
      s.deleteTag(String(change.name));
    } else if (kind === "settings.upsert") {
      s.setKv("settings", JSON.stringify(change.data));
    }
    return undefined;
  }

  /** After a pull from zero: push again what the server lacks, without touching unsent work. */
  function reconcileAfterResync(s: Store, seen: Set<string>): void {
    const missing = s
      .entries()
      .filter((e) => !seen.has(e.id))
      .sort((a, b) => (a.recordedAt + a.id < b.recordedAt + b.id ? -1 : 1));
    for (const e of missing) {
      // One full create replaces the entry's pending edits; their effect is already in the local row.
      for (const item of s.outboxFor(e.id)) if (item.op === "put") s.removeOutbox(item.seq);
      const fields: Json = {
        pinnedAt: e.pinnedAt,
        pinnedTz: e.pinnedTz,
        recordedAt: e.recordedAt,
        recordedTz: e.recordedTz,
      };
      if (e.title !== null) fields.title = e.title;
      if (e.note !== null) fields.note = e.note;
      const tagsAdd = e.tags.map((name) => s.tag(name)?.displayName ?? name);
      s.addOutbox({
        mutationId: deps.nextMutationId(),
        op: "put",
        entryId: e.id,
        fields,
        tagsAdd,
        sent: false,
      });
      s.updateEntry(e.id, { version: 0, audio_status: "awaiting_upload" });
    }
    // Audio the server no longer has is uploaded again; a conflict file stays a conflict.
    for (const a of s.audio()) {
      const entry = s.entry(a.entryId);
      if (a.state === "uploaded" && entry !== undefined && entry.audioStatus === "awaiting_upload")
        s.setAudioState(a.entryId, "pending");
    }
  }

  async function pullNow(): Promise<boolean> {
    const account = user;
    const s = store();
    if (s.auth() !== "signedIn") return false;
    let seen: Set<string> | undefined;
    for (;;) {
      const cursor = s.cursor();
      const query: Record<string, string> = { since: String(cursor.since), limit: PAGE };
      if (cursor.epoch !== null) query.epoch = cursor.epoch;
      const res = await send(account, { method: "GET", path: `${API}/sync/changes`, query });
      if (!stillOwner(s)) return false;
      const outcome = classify(s, res);
      if (outcome === "resync") {
        const epoch = stringOr(((res?.body as Json).details as Json | undefined)?.epoch);
        writeTo(s, (w) => w.setCursor({ since: 0, epoch }));
        seen = new Set();
        continue;
      }
      if (outcome !== "ok") {
        deps.onChange?.();
        return false;
      }
      const page = res?.body as {
        epoch: string;
        changes: Json[];
        nextSince: number;
        hasMore: boolean;
      };
      // One transaction per page: its changes and its cursor are saved together or not at all.
      const purged: string[] = [];
      writeTo(s, (w) => {
        for (const change of page.changes) {
          const result = applyChange(w, change);
          if (result === undefined) continue;
          if ("upserted" in result) seen?.add(result.upserted);
          else purged.push(result.purged);
        }
        w.setCursor({ since: page.nextSince, epoch: page.epoch });
      });
      // Only once the page is committed: files deleted for a page that rolled back would be lost.
      // One that fails does not stop the others: the cursor has moved, so none is asked again.
      for (const id of purged) {
        try {
          deps.onEntryPurged?.(id);
        } catch {
          // its file stays behind; the entry is gone either way
        }
      }
      if (!page.hasMore) break;
    }
    if (seen !== undefined) {
      const returned = seen;
      writeTo(s, (w) => reconcileAfterResync(w, returned));
    }
    return true;
  }

  // ---------------------------------------------------------------- audio

  async function uploadNow(): Promise<boolean> {
    const account = user;
    const s = store();
    if (s.auth() !== "signedIn") return false;
    for (const audio of s.audio()) {
      if (audio.state !== "pending") continue;
      const entry = s.entry(audio.entryId);
      // The server must know the entry first.
      if (entry === undefined || entry.version === 0) continue;
      const res = await send(account, {
        method: "PUT",
        path: `${API}/entries/${audio.entryId}/audio`,
        headers: {
          "Content-Type": "audio/aac",
          "X-Content-SHA256": audio.sha256,
          "X-Duration-Ms": String(audio.durationMs),
        },
        file: { entryId: audio.entryId },
      });
      if (!stillOwner(s)) return false;
      const outcome = classify(s, res);
      if (outcome === "ok") {
        writeTo(s, (w) => {
          w.setAudioState(audio.entryId, "uploaded");
          const snapshot = (res?.body as Json | undefined)?.entry as Json | undefined;
          if (snapshot !== undefined) applyServerEntry(w, snapshot);
        });
      } else if (outcome === "audioConflict" || outcome === "entryDeleted") {
        // The server will never take this file. It is kept for good and flagged, not sent again.
        writeTo(s, (w) => w.setAudioState(audio.entryId, "conflict"));
      } else if (outcome === "refused") {
        const code = errorCode(res as SyncResponse);
        // A damaged transfer is simply sent again next time; anything else is a conflict.
        if (code !== "audio.hash_mismatch")
          writeTo(s, (w) => w.setAudioState(audio.entryId, "conflict"));
      } else {
        deps.onChange?.();
        return false;
      }
    }
    return true;
  }

  /**
   * "Too old" is the server's answer to this version of the app, not a state of the account:
   * the app may have been updated since, or the server taken back. So every sync asks again,
   * and a 426 says it once more (vector client-outdated-still-records).
   */
  function askAgainIfOutdated(): void {
    write((s) => {
      if (s.auth() === "outdated") s.setKv("auth", "signedIn");
    });
  }
  function askAgain<T>(run: () => Promise<T>): () => Promise<T> {
    return () => {
      askAgainIfOutdated();
      return run();
    };
  }

  return {
    async load(state: LocalState): Promise<void> {
      user = state.user;
      write((s) => s.replaceAll(state));
    },
    async apply(action: LocalAction): Promise<void> {
      if (action.action === "signIn") {
        user = action.user;
        write((s) => s.setKv("auth", "signedIn"));
        return;
      }
      write((s) => applyAction(s, action));
    },
    push: () => serial(askAgain(pushNow)).then(() => undefined),
    pull: () => serial(askAgain(pullNow)).then(() => undefined),
    uploadAudio: () => serial(askAgain(uploadNow)).then(() => undefined),
    lastProblem: () => problem,
    sync: () =>
      serial(async () => {
        askAgainIfOutdated();
        if (!(await pushNow())) return;
        if (!(await pullNow())) return;
        await uploadNow();
      }),
    async snapshot(): Promise<LocalState> {
      return store().snapshot(user);
    },
    async serverAudio() {
      return store().serverAudio();
    },
    async settings() {
      return store().settings();
    },
  };
}
