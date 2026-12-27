// The local database of one user on one server. Plain SQL over a SqlDriver, so the same
// statements run on the phone (expo-sqlite) and in the Node tests (better-sqlite3).
// Methods here never open a transaction: the engine wraps each logical change in one.
import type { SqlDriver, SqlValue } from "./sql";
import { inOrder } from "../tags/order";
import type { AudioFile, Cursor, Entry, LocalState, OutboxItem, Tag } from "./vector";

// Every step runs once, in order, on databases of any earlier version. A shipped step is
// never edited or removed: a change is a new step at the end. Steps are split on `;`, so a
// statement never contains one.
export const MIGRATIONS: string[] = [
  `create table entries (
     id text primary key,
     pinned_at text not null, pinned_tz text not null,
     recorded_at text not null, recorded_tz text not null,
     title text, note text, deleted_at text,
     audio_status text not null, version integer not null,
     extra text not null default '{}',
     capture text not null default 'saved'
   );
   create table entry_tags (entry_id text not null, name text not null, primary key (entry_id, name));
   create table tags (name text primary key, display_name text not null, color text);
   create table outbox (
     seq integer primary key autoincrement,
     mutation_id text not null unique,
     op text not null, entry_id text not null,
     fields text, tags_add text, tags_remove text,
     sent integer not null default 0, parked integer not null default 0,
     deleted_at text
   );
   create index outbox_entry on outbox (entry_id, seq);
   create table audio (entry_id text primary key, sha256 text not null, duration_ms integer not null, state text not null);
   create table kv (key text primary key, value text not null)`,
  // The order of an entry's tags. An app without it may already have read past an order given on
  // another device, so all is read once more: a cursor without an epoch is answered with a resync,
  // which also sends again what the server turns out not to have.
  `alter table entry_tags add column position integer not null default 0;
   alter table outbox add column tags_order text;
   update kv set value = '{"since":1,"epoch":null}'
     where key = 'cursor' and json_extract(value, '$.since') > 0`,
];
// entries.extra: server-only snapshot fields (local date, duration, size, hash, loudness,
//   timestamps) as JSON. entries.capture: 'recording' while a capture is in progress (the
//   crash marker), else 'saved'. outbox.deleted_at: for a delete, the local deletion time,
//   re-applied when a pull brings the entry back live.

/** The per-user settings a client acts on; the server holds and syncs them. */
export type UserSettings = {
  transitionSounds: boolean;
  transitionSoundVolume: number;
  loudnessMatching: boolean;
  playbackGapMs: number;
  theme: "system" | "light" | "dark";
};
export const DEFAULT_SETTINGS: UserSettings = {
  transitionSounds: true,
  transitionSoundVolume: 0.5,
  loudnessMatching: true,
  playbackGapMs: 1000,
  theme: "system",
};
/** The server's measurements of an entry's stored audio. */
export type ServerAudio = {
  durationMs: number;
  loudnessLufs: number | null;
  sizeBytes: number | null;
};
export type OutboxRow = OutboxItem & { seq: number; deletedAt: string | null };
export type EntryRow = Entry & { extra: Record<string, unknown> };
type Row = Record<string, SqlValue>;

const EXTRA_KEYS = [
  "pinnedLocalDate",
  "audioDurationMs",
  "audioSize",
  "audioSha256",
  "audioLoudnessLufs",
  "createdAt",
  "updatedAt",
];
const text = (v: SqlValue | undefined): string | null =>
  v === null || v === undefined ? null : String(v);

function toOutboxRow(r: Row): OutboxRow {
  const item: OutboxRow = {
    seq: Number(r.seq),
    mutationId: String(r.mutation_id),
    op: String(r.op) as OutboxItem["op"],
    entryId: String(r.entry_id),
    sent: Number(r.sent) === 1,
    deletedAt: text(r.deleted_at),
  };
  if (r.fields !== null) item.fields = JSON.parse(String(r.fields)) as Record<string, unknown>;
  if (r.tags_add !== null) item.tagsAdd = JSON.parse(String(r.tags_add)) as string[];
  if (r.tags_remove !== null) item.tagsRemove = JSON.parse(String(r.tags_remove)) as string[];
  if (r.tags_order !== null) item.tagsOrder = JSON.parse(String(r.tags_order)) as string[];
  if (Number(r.parked) === 1) item.parked = true;
  return item;
}

export class Store {
  constructor(readonly db: SqlDriver) {
    db.transaction(() => {
      db.run("create table if not exists schema_version (version integer not null)");
      const current =
        db.get<{ v: number | null }>("select max(version) as v from schema_version")?.v ?? 0;
      MIGRATIONS.slice(current).forEach((sql, i) => {
        for (const statement of sql
          .split(";")
          .map((s) => s.trim())
          .filter((s) => s !== ""))
          db.run(statement);
        db.run("insert into schema_version (version) values (?)", [current + i + 1]);
      });
    });
  }

  // ---- key/value: auth state and the sync cursor
  kv(key: string): string | undefined {
    return this.db.get<{ value: string }>("select value from kv where key = ?", [key])?.value;
  }
  setKv(key: string, value: string): void {
    this.db.run(
      "insert into kv (key, value) values (?, ?) on conflict (key) do update set value = excluded.value",
      [key, value],
    );
  }
  auth(): LocalState["auth"] {
    return (this.kv("auth") as LocalState["auth"] | undefined) ?? "signedIn";
  }
  cursor(): Cursor {
    const raw = this.kv("cursor");
    return raw === undefined ? { since: 0, epoch: null } : (JSON.parse(raw) as Cursor);
  }
  setCursor(cursor: Cursor): void {
    this.setKv("cursor", JSON.stringify(cursor));
  }

  // ---- entries
  entry(id: string): EntryRow | undefined {
    const r = this.db.get<Row>("select * from entries where id = ?", [id]);
    return r === undefined ? undefined : this.toEntry(r);
  }
  entries(): EntryRow[] {
    // All tags in one query, not one query per entry.
    const tags = new Map<string, string[]>();
    for (const row of this.db.all<{ entry_id: string; name: string }>(
      "select entry_id, name from entry_tags order by position, name",
    )) {
      const list = tags.get(row.entry_id);
      if (list === undefined) tags.set(row.entry_id, [row.name]);
      else list.push(row.name);
    }
    return this.db
      .all<Row>("select * from entries order by id")
      .map((r) => this.toEntry(r, tags.get(String(r.id)) ?? []));
  }
  private toEntry(r: Row, tags?: string[]): EntryRow {
    const id = String(r.id);
    return {
      id,
      pinnedAt: String(r.pinned_at),
      pinnedTz: String(r.pinned_tz),
      recordedAt: String(r.recorded_at),
      recordedTz: String(r.recorded_tz),
      title: text(r.title),
      note: text(r.note),
      tags: tags ?? this.entryTags(id),
      deletedAt: text(r.deleted_at),
      audioStatus: String(r.audio_status) as Entry["audioStatus"],
      version: Number(r.version),
      extra: JSON.parse(String(r.extra ?? "{}")) as Record<string, unknown>,
    };
  }
  /** Inserts or replaces an entry from an entry-shaped object (a server snapshot or a local create). */
  putEntry(e: Record<string, unknown>): void {
    const extra = Object.fromEntries(
      EXTRA_KEYS.filter((k) => e[k] !== undefined).map((k) => [k, e[k]]),
    );
    const nullable = (v: unknown): string | null => (typeof v === "string" ? v : null);
    this.db.run(
      `insert into entries (id, pinned_at, pinned_tz, recorded_at, recorded_tz, title, note, deleted_at, audio_status, version, extra)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict (id) do update set pinned_at = excluded.pinned_at, pinned_tz = excluded.pinned_tz,
         recorded_at = excluded.recorded_at, recorded_tz = excluded.recorded_tz, title = excluded.title,
         note = excluded.note, deleted_at = excluded.deleted_at, audio_status = excluded.audio_status,
         version = excluded.version, extra = excluded.extra`,
      [
        String(e.id),
        String(e.pinnedAt),
        String(e.pinnedTz),
        String(e.recordedAt),
        String(e.recordedTz),
        nullable(e.title),
        nullable(e.note),
        nullable(e.deletedAt),
        String(e.audioStatus),
        Number(e.version),
        JSON.stringify(extra),
      ],
    );
    this.setEntryTags(String(e.id), Array.isArray(e.tags) ? (e.tags as string[]) : []);
  }
  updateEntry(
    id: string,
    set: Partial<
      Record<
        "pinned_at" | "pinned_tz" | "title" | "note" | "deleted_at" | "audio_status" | "version",
        SqlValue
      >
    >,
  ): void {
    const keys = Object.keys(set) as (keyof typeof set)[];
    if (keys.length === 0) return;
    this.db.run(`update entries set ${keys.map((k) => `${k} = ?`).join(", ")} where id = ?`, [
      ...keys.map((k) => set[k] ?? null),
      id,
    ]);
  }
  /** Removes an entry and everything that hangs on it. Only a purge from the server calls this. */
  deleteEntry(id: string): void {
    for (const table of ["entry_tags", "outbox", "audio"])
      this.db.run(`delete from ${table} where entry_id = ?`, [id]);
    this.db.run("delete from entries where id = ?", [id]);
  }
  entryTags(id: string): string[] {
    return this.db
      .all<{ name: string }>(
        "select name from entry_tags where entry_id = ? order by position, name",
        [id],
      )
      .map((r) => r.name);
  }
  setEntryTags(id: string, names: string[]): void {
    this.db.run("delete from entry_tags where entry_id = ?", [id]);
    for (const name of names) this.addEntryTag(id, name);
  }
  /** Puts a tag at the end of the entry's; one it has keeps its place. */
  addEntryTag(id: string, name: string): void {
    this.db.run(
      `insert or ignore into entry_tags (entry_id, name, position)
       values (?, ?, (select coalesce(max(position) + 1, 0) from entry_tags where entry_id = ?))`,
      [id, name, id],
    );
  }
  /** Puts the entry's tags in `order`; tells whether that changed anything. */
  orderEntryTags(id: string, order: readonly string[]): boolean {
    const now = this.entryTags(id);
    const next = inOrder(now, order);
    if (next.every((name, i) => name === now[i])) return false;
    this.setEntryTags(id, next);
    return true;
  }
  removeEntryTag(id: string, name: string): void {
    this.db.run("delete from entry_tags where entry_id = ? and name = ?", [id, name]);
  }

  // ---- tags
  tags(): Tag[] {
    return this.db
      .all<{ name: string; display_name: string; color: string | null }>(
        "select * from tags order by name",
      )
      .map((r) => ({ name: r.name, displayName: r.display_name, color: r.color }));
  }
  tag(name: string): Tag | undefined {
    const r = this.db.get<{ name: string; display_name: string; color: string | null }>(
      "select * from tags where name = ?",
      [name],
    );
    return r === undefined
      ? undefined
      : { name: r.name, displayName: r.display_name, color: r.color };
  }
  putTag(tag: Tag): void {
    this.db.run(
      "insert into tags (name, display_name, color) values (?, ?, ?) on conflict (name) do update set display_name = excluded.display_name, color = excluded.color",
      [tag.name, tag.displayName, tag.color],
    );
  }
  deleteTag(name: string): void {
    this.db.run("delete from tags where name = ?", [name]);
  }

  // ---- outbox
  outbox(): OutboxRow[] {
    return this.db.all<Row>("select * from outbox order by seq").map(toOutboxRow);
  }
  outboxFor(entryId: string): OutboxRow[] {
    return this.db
      .all<Row>("select * from outbox where entry_id = ? order by seq", [entryId])
      .map(toOutboxRow);
  }
  outboxItem(seq: number): OutboxRow | undefined {
    const r = this.db.get<Row>("select * from outbox where seq = ?", [seq]);
    return r === undefined ? undefined : toOutboxRow(r);
  }
  addOutbox(item: OutboxItem & { deletedAt?: string | null }): void {
    const json = (v: unknown[] | Record<string, unknown> | undefined): string | null =>
      v === undefined || (Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0)
        ? null
        : JSON.stringify(v);
    this.db.run(
      "insert into outbox (mutation_id, op, entry_id, fields, tags_add, tags_remove, tags_order, sent, parked, deleted_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        item.mutationId,
        item.op,
        item.entryId,
        json(item.fields),
        json(item.tagsAdd),
        json(item.tagsRemove),
        json(item.tagsOrder),
        item.sent ? 1 : 0,
        item.parked === true ? 1 : 0,
        item.deletedAt ?? null,
      ],
    );
  }
  updateOutboxContent(
    seq: number,
    fields: Record<string, unknown>,
    tagsAdd: string[],
    tagsRemove: string[],
    tagsOrder: string[] | undefined,
  ): void {
    this.db.run(
      "update outbox set fields = ?, tags_add = ?, tags_remove = ?, tags_order = ? where seq = ?",
      [
        Object.keys(fields).length > 0 ? JSON.stringify(fields) : null,
        tagsAdd.length > 0 ? JSON.stringify(tagsAdd) : null,
        tagsRemove.length > 0 ? JSON.stringify(tagsRemove) : null,
        tagsOrder !== undefined && tagsOrder.length > 0 ? JSON.stringify(tagsOrder) : null,
        seq,
      ],
    );
  }
  markSent(seq: number): void {
    this.db.run("update outbox set sent = 1 where seq = ?", [seq]);
  }
  park(seq: number): void {
    this.db.run("update outbox set parked = 1 where seq = ?", [seq]);
  }
  removeOutbox(seq: number): void {
    this.db.run("delete from outbox where seq = ?", [seq]);
  }

  // ---- audio files
  audio(): AudioFile[] {
    return this.db
      .all<{ entry_id: string; sha256: string; duration_ms: number; state: string }>(
        "select * from audio order by entry_id",
      )
      .map((r) => ({
        entryId: r.entry_id,
        sha256: r.sha256,
        durationMs: r.duration_ms,
        state: r.state as AudioFile["state"],
      }));
  }
  putAudio(a: AudioFile): void {
    this.db.run(
      "insert into audio (entry_id, sha256, duration_ms, state) values (?, ?, ?, ?) on conflict (entry_id) do update set sha256 = excluded.sha256, duration_ms = excluded.duration_ms, state = excluded.state",
      [a.entryId, a.sha256, a.durationMs, a.state],
    );
  }
  setAudioState(entryId: string, state: AudioFile["state"]): void {
    this.db.run("update audio set state = ? where entry_id = ?", [state, entryId]);
  }

  // ---- whole-state access, for tests and first launch
  replaceAll(state: LocalState): void {
    for (const table of ["entries", "entry_tags", "tags", "outbox", "audio", "kv"])
      this.db.run(`delete from ${table}`);
    this.setKv("auth", state.auth);
    this.setCursor(state.cursor);
    for (const e of state.entries) this.putEntry(e);
    for (const t of state.tags) this.putTag(t);
    for (const o of state.outbox) this.addOutbox(o);
    for (const a of state.audio) this.putAudio(a);
  }
  /** The user's settings as last pulled from the server; undefined before the first pull. */
  settings(): UserSettings | undefined {
    const raw = this.kv("settings");
    if (raw === undefined) return undefined;
    try {
      const data = JSON.parse(raw) as { displayName?: string; settings?: Partial<UserSettings> };
      return { ...DEFAULT_SETTINGS, ...data.settings };
    } catch {
      return undefined;
    }
  }
  /**
   * What the server measured of each entry's stored audio: its length and loudness. Kept
   * beside the snapshot, not in it: the snapshot is what the sync vectors compare.
   */
  serverAudio(): Record<string, ServerAudio> {
    const out: Record<string, ServerAudio> = {};
    // Only these values are read, by the database, so no row is parsed in JavaScript.
    for (const row of this.db.all<{
      id: string;
      duration: number | null;
      loudness: number | null;
      size: number | null;
    }>(
      `select id, json_extract(extra, '$.audioDurationMs') as duration,
              json_extract(extra, '$.audioLoudnessLufs') as loudness,
              json_extract(extra, '$.audioSize') as size
         from entries where json_extract(extra, '$.audioDurationMs') is not null`,
    )) {
      if (typeof row.duration !== "number") continue;
      out[row.id] = {
        durationMs: row.duration,
        loudnessLufs: typeof row.loudness === "number" ? row.loudness : null,
        sizeBytes: typeof row.size === "number" ? row.size : null,
      };
    }
    return out;
  }
  snapshot(user: string): LocalState {
    return {
      user,
      auth: this.auth(),
      cursor: this.cursor(),
      entries: this.entries().map(({ extra: _extra, ...entry }) => entry),
      tags: this.tags(),
      outbox: this.outbox().map(({ seq: _seq, deletedAt: _deletedAt, ...item }) => item),
      audio: this.audio(),
    };
  }
}
