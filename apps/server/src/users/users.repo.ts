import { Inject, Injectable } from "@nestjs/common";
import { and, count, eq, isNull } from "drizzle-orm";
import { DB, type Db, type DbOrTx } from "../db/database.js";
import { users } from "../db/schema.js";

export type UserRow = typeof users.$inferSelect;

/** The accounts table. Not user-scoped: it is used by authentication and by admins. */
@Injectable()
export class UsersRepo {
  constructor(@Inject(DB) private readonly db: Db) {}

  count(tx: DbOrTx = this.db): number {
    return tx.select({ n: count() }).from(users).get()?.n ?? 0;
  }

  countEnabledAdmins(tx: DbOrTx = this.db): number {
    return (
      tx
        .select({ n: count() })
        .from(users)
        .where(and(eq(users.role, "admin"), isNull(users.disabledAt)))
        .get()?.n ?? 0
    );
  }

  byId(id: string, tx: DbOrTx = this.db): UserRow | undefined {
    return tx.select().from(users).where(eq(users.id, id)).get();
  }

  byUsername(username: string, tx: DbOrTx = this.db): UserRow | undefined {
    return tx.select().from(users).where(eq(users.username, username)).get();
  }

  all(tx: DbOrTx = this.db): UserRow[] {
    return tx.select().from(users).orderBy(users.createdAt).all();
  }

  insert(tx: DbOrTx, row: typeof users.$inferInsert): void {
    tx.insert(users).values(row).run();
  }

  update(tx: DbOrTx, id: string, set: Partial<typeof users.$inferInsert>): void {
    tx.update(users).set(set).where(eq(users.id, id)).run();
  }
}
