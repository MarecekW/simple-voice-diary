import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { memoryDriver } from "../../test/sqlite-driver";
import { MIGRATIONS, Store } from "./store";

type MasterRow = { type: string; name: string; tbl_name: string; sql: string | null };
const schemaOf = (db: Database.Database): MasterRow[] =>
  db
    .prepare("select type, name, tbl_name, sql from sqlite_master order by type, name")
    .all() as MasterRow[];
// Taken from a database the 0.1.4 app created. Phones and desktops hold databases in this
// shape, so it never changes, and the first step must still make exactly it.
const v014Schema = (): MasterRow[] =>
  JSON.parse(
    readFileSync(new URL("../../test/schema-v0.1.4.json", import.meta.url), "utf8"),
  ) as MasterRow[];

describe("migrations", () => {
  it("make the schema 0.1.4 created with their first step", () => {
    const db = new Database(":memory:");
    db.exec("create table schema_version (version integer not null)");
    db.exec(MIGRATIONS[0] ?? "");
    expect(schemaOf(db)).toEqual(v014Schema());
  });

  it.each(MIGRATIONS.map((step, i) => [i + 1, step] as const))(
    "step %i means the same split on ';' as run whole",
    (n, step) => {
      // The store runs a step one `;`-separated statement at a time. A `;` inside a statement
      // (a string, a trigger) would split it wrongly; SQLite's own parser is the reference.
      const whole = new Database(":memory:");
      const split = new Database(":memory:");
      for (const earlier of MIGRATIONS.slice(0, n - 1)) {
        whole.exec(earlier);
        split.exec(earlier);
      }
      whole.exec(step);
      for (const statement of step
        .split(";")
        .map((s) => s.trim())
        .filter((s) => s !== ""))
        split.prepare(statement).run();
      expect(schemaOf(split)).toEqual(schemaOf(whole));
    },
  );

  /** A database as 0.1.4 to 0.1.6 left it. */
  const oldDatabase = (): Database.Database => {
    const db = new Database(":memory:");
    const created = v014Schema().filter((o) => o.name !== "sqlite_sequence");
    // Tables before the indexes on them; sqlite makes its own indexes (no `sql`).
    for (const type of ["table", "index"])
      for (const o of created) if (o.type === type && o.sql !== null) db.exec(o.sql);
    db.exec("insert into schema_version (version) values (1)");
    return db;
  };

  it("keep what a database 0.1.4 left holds", () => {
    const db = oldDatabase();
    db.exec(
      `insert into outbox (mutation_id, op, entry_id, sent) values ('m1', 'delete', 'e1', 1);
       insert into tags (name, display_name, color) values ('walk', 'Walk', '#d64545')`,
    );
    const store = new Store(memoryDriver(db));
    expect(store.outbox()).toMatchObject([{ mutationId: "m1", op: "delete", sent: true }]);
    expect(store.tags()).toEqual([{ name: "walk", displayName: "Walk", color: "#d64545" }]);
    const fresh = new Database(":memory:");
    new Store(memoryDriver(fresh));
    expect(schemaOf(db)).toEqual(schemaOf(fresh));
  });

  it("have everything read once more, for the order of tags given on other devices", () => {
    const cursorAfter = (cursor: string | undefined) => {
      const db = oldDatabase();
      db.exec("insert into entry_tags (entry_id, name) values ('e1', 'walk'), ('e1', 'family')");
      if (cursor !== undefined)
        db.prepare("insert into kv (key, value) values ('cursor', ?)").run(cursor);
      const store = new Store(memoryDriver(db));
      // Until then in the order they were shown in, and a new one at the end.
      store.addEntryTag("e1", "bus");
      expect(store.entryTags("e1")).toEqual(["family", "walk", "bus"]);
      return store.cursor();
    };
    expect(cursorAfter('{"since":900,"epoch":"ep-1"}')).toEqual({ since: 1, epoch: null });
    expect(cursorAfter('{"since":0,"epoch":"ep-1"}')).toEqual({ since: 0, epoch: "ep-1" });
    expect(cursorAfter(undefined)).toEqual({ since: 0, epoch: null });
  });
});

const serverEntry = (id: string, extra: Record<string, unknown>): Record<string, unknown> => ({
  id,
  pinnedAt: "2026-11-11T08:00:00.000Z",
  pinnedTz: "Europe/Bratislava",
  recordedAt: "2026-11-11T08:00:00.000Z",
  recordedTz: "Europe/Bratislava",
  title: null,
  note: null,
  tags: [],
  deletedAt: null,
  audioStatus: "ready",
  version: 3,
  ...extra,
});

describe("Store.serverAudio", () => {
  it("gives the server's length, loudness and size for entries whose audio it has measured", () => {
    const store = new Store(memoryDriver());
    store.putEntry(
      serverEntry("a", { audioDurationMs: 61_250, audioLoudnessLufs: -19.4, audioSize: 491_000 }),
    );
    store.putEntry(serverEntry("b", { audioDurationMs: 4_000 }));
    store.putEntry(serverEntry("c", { audioStatus: "processing" }));
    expect(store.serverAudio()).toEqual({
      a: { durationMs: 61_250, loudnessLufs: -19.4, sizeBytes: 491_000 },
      b: { durationMs: 4_000, loudnessLufs: null, sizeBytes: null },
    });
  });

  it("is not part of the snapshot the sync vectors compare", () => {
    const store = new Store(memoryDriver());
    store.putEntry(serverEntry("a", { audioDurationMs: 61_250 }));
    expect(store.snapshot("u").entries[0]).not.toHaveProperty("audioDurationMs");
  });
});

describe("Store.settings", () => {
  it("is undefined before the first pull, then what the server sent over the defaults", () => {
    const store = new Store(memoryDriver());
    expect(store.settings()).toBeUndefined();
    store.setKv(
      "settings",
      JSON.stringify({ displayName: "M", settings: { transitionSounds: false, theme: "dark" } }),
    );
    expect(store.settings()).toMatchObject({
      transitionSounds: false,
      theme: "dark",
      loudnessMatching: true,
    });
  });
});
