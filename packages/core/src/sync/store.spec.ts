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
// shape, so it never changes; a new migration step adds to the schema the first test and
// "keep what a database 0.1.4 left holds" expect once the store has opened the database.
const v014Schema = (): MasterRow[] =>
  JSON.parse(
    readFileSync(new URL("../../test/schema-v0.1.4.json", import.meta.url), "utf8"),
  ) as MasterRow[];

describe("migrations", () => {
  it("leave a new database with the schema 0.1.4 created", () => {
    const db = new Database(":memory:");
    new Store(memoryDriver(db));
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

  it("keep what a database 0.1.4 left holds", () => {
    const db = new Database(":memory:");
    const created = v014Schema().filter((o) => o.name !== "sqlite_sequence");
    // Tables before the indexes on them; sqlite makes its own indexes (no `sql`).
    for (const type of ["table", "index"])
      for (const o of created) if (o.type === type && o.sql !== null) db.exec(o.sql);
    db.exec("insert into schema_version (version) values (1)");
    db.exec(
      `insert into outbox (mutation_id, op, entry_id, sent) values ('m1', 'delete', 'e1', 1);
       insert into tags (name, display_name, color) values ('walk', 'Walk', '#d64545')`,
    );
    const store = new Store(memoryDriver(db));
    expect(store.outbox()).toMatchObject([{ mutationId: "m1", op: "delete", sent: true }]);
    expect(store.tags()).toEqual([{ name: "walk", displayName: "Walk", color: "#d64545" }]);
    expect(schemaOf(db)).toEqual(v014Schema());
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
