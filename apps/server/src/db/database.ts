import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { MIN_CLIENT_VERSION } from "../version.js";
import * as schema from "./schema.js";

export type Db = BetterSQLite3Database<typeof schema>;
/** A transaction handle. Repositories accept either, so they compose into larger transactions. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;
export const DB = Symbol("DB");

/** The database file in a data directory. */
export const databaseFile = (dataDir: string): string => join(dataDir, "db", "diary.sqlite");

/** `apps/server/drizzle`, whether this file runs from `src/db` or from `dist/db`. */
const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** Values every instance needs. Created on first boot, never overwritten. */
const META_DEFAULTS: Record<string, () => string> = {
  instance_id: () => randomUUID(),
  sync_epoch: () => randomUUID(),
};

/** How many migrations the code has, and how many this database has applied. */
function pendingMigrations(sqlite: Database.Database): number {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8")) as {
    entries: unknown[];
  };
  const hasTable = sqlite
    .prepare("select 1 from sqlite_master where name = '__drizzle_migrations'")
    .get();
  const applied = hasTable
    ? (sqlite.prepare("select count(*) as n from __drizzle_migrations").get() as { n: number }).n
    : 0;
  return journal.entries.length - applied;
}

/**
 * Opens (creating if needed) the SQLite database and brings it to the current schema.
 * `dataDir` of `:memory:` gives a throwaway in-memory database, used for OpenAPI generation.
 */
export function openDatabase(
  dataDir: string,
  now: () => Date = () => new Date(),
): { db: Db; close: () => void } {
  let file = ":memory:";
  if (dataDir !== ":memory:") {
    mkdirSync(join(dataDir, "db"), { recursive: true });
    file = databaseFile(dataDir);
  }
  const existed = file !== ":memory:" && existsSync(file);
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");

  const pending = pendingMigrations(sqlite);
  if (pending < 0) {
    sqlite.close();
    throw new Error(
      "This data directory was written by a newer version of Simple Voice Diary. Start that version, or restore a backup from before the upgrade.",
    );
  }
  if (existed && pending > 0) {
    // A copy to go back to if a migration goes wrong. VACUUM INTO refuses an
    // existing target, so write under a temporary name and rename.
    const dir = join(dataDir, "backups");
    mkdirSync(dir, { recursive: true });
    const stamp = now().toISOString().replace(/[:.]/g, "-");
    const target = join(dir, `pre-migration-${stamp}.sqlite`);
    sqlite.prepare("vacuum into ?").run(`${target}.tmp`);
    renameSync(`${target}.tmp`, target);
  }

  const db = drizzle(sqlite, { schema });
  // SQLite ignores a change to foreign_keys inside a transaction, and a migration that
  // recreates a table must not cascade into its children. So: off, migrate, verify, on.
  sqlite.pragma("foreign_keys = OFF");
  migrate(db, { migrationsFolder: MIGRATIONS });
  const broken = sqlite.pragma("foreign_key_check") as unknown[];
  if (broken.length > 0) {
    sqlite.close();
    throw new Error(`Migration left ${broken.length} broken foreign key reference(s).`);
  }
  sqlite.pragma("foreign_keys = ON");

  for (const [key, make] of Object.entries(META_DEFAULTS)) {
    db.insert(schema.meta).values({ key, value: make() }).onConflictDoNothing().run();
  }
  // The release decides which apps it accepts, so a new version can raise it (and a server
  // taken back to an older version lowers it again).
  writeMeta(db, "min_client_version", MIN_CLIENT_VERSION);
  return { db, close: () => sqlite.close() };
}

export function readMeta(db: DbOrTx, key: string): string | undefined {
  return db.select().from(schema.meta).where(eq(schema.meta.key, key)).get()?.value;
}

/** The oldest app version this server accepts. Every start writes it. */
export function minClientVersion(db: DbOrTx): string {
  return readMeta(db, "min_client_version") ?? MIN_CLIENT_VERSION;
}

export function writeMeta(db: DbOrTx, key: string, value: string): void {
  db.insert(schema.meta)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.meta.key, set: { value } })
    .run();
}
