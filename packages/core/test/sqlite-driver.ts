import Database from "better-sqlite3";
import type { SqlDriver, SqlValue } from "../src/sync/sql";

/** The SqlDriver for Node tests: an in-memory better-sqlite3 database, or the one given. */
export function memoryDriver(db = new Database(":memory:")): SqlDriver {
  return {
    run: (sql, params = []) => void db.prepare(sql).run(...params),
    all: <T>(sql: string, params: SqlValue[] = []) => db.prepare(sql).all(...params) as T[],
    get: <T>(sql: string, params: SqlValue[] = []) =>
      db.prepare(sql).get(...params) as T | undefined,
    transaction: (fn) => db.transaction(fn)(),
  };
}
