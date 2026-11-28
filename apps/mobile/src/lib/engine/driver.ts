import type { SqlDriver, SqlValue } from "@repo/core";
import { openDatabaseSync } from "expo-sqlite";

/**
 * The engine's database on the phone: expo-sqlite's synchronous API, so a transaction body
 * cannot await in the middle. The same SQL runs in the Node tests on better-sqlite3.
 */
export function openDriver(name: string): SqlDriver {
  const db = openDatabaseSync(`${name}.db`);
  db.execSync("pragma journal_mode = WAL; pragma busy_timeout = 5000;");
  return {
    run: (sql, params = []) => void db.runSync(sql, params),
    all: <T>(sql: string, params: SqlValue[] = []) => db.getAllSync<T>(sql, params),
    get: <T>(sql: string, params: SqlValue[] = []) => db.getFirstSync<T>(sql, params) ?? undefined,
    transaction: <T>(fn: () => T): T => {
      let result!: T;
      db.withTransactionSync(() => {
        result = fn();
      });
      return result;
    },
  };
}
