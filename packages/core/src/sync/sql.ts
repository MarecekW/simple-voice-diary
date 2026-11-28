/**
 * The only thing the sync store needs from a database. Synchronous on purpose: both
 * `expo-sqlite` (its sync API) and `better-sqlite3` provide it, and a transaction body
 * that cannot be async cannot await in the middle of one.
 */
export type SqlValue = string | number | null;

export interface SqlDriver {
  run(sql: string, params?: SqlValue[]): void;
  all<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): T[];
  get<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): T | undefined;
  /** Runs `fn` in one transaction; rolls back if it throws. `fn` must not be async. */
  transaction<T>(fn: () => T): T;
}
