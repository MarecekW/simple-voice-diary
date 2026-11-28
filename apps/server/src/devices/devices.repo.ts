import { Inject, Injectable } from "@nestjs/common";
import { and, eq, isNull, ne } from "drizzle-orm";
import { DB, type Db, type DbOrTx } from "../db/database.js";
import { devices } from "../db/schema.js";

export type DeviceRow = typeof devices.$inferSelect;

/** Devices. Every method that returns or changes a device takes the owning user first. */
@Injectable()
export class DevicesRepo {
  constructor(@Inject(DB) private readonly db: Db) {}

  insert(tx: DbOrTx, row: typeof devices.$inferInsert): void {
    tx.insert(devices).values(row).run();
  }

  /** Authentication only: the token is the credential, so there is no user to scope by yet. */
  byTokenHash(tokenHash: string): DeviceRow | undefined {
    return this.db.select().from(devices).where(eq(devices.tokenHash, tokenHash)).get();
  }

  listActive(userId: string): DeviceRow[] {
    return this.db
      .select()
      .from(devices)
      .where(and(eq(devices.userId, userId), isNull(devices.revokedAt)))
      .orderBy(devices.createdAt)
      .all();
  }

  /** One of this user's signed-in devices. */
  activeById(userId: string, id: string): DeviceRow | undefined {
    return this.db
      .select()
      .from(devices)
      .where(and(eq(devices.userId, userId), eq(devices.id, id), isNull(devices.revokedAt)))
      .get();
  }

  /** The renamed device, or undefined when it is not one of this user's signed-in devices. */
  rename(userId: string, id: string, name: string): DeviceRow | undefined {
    return this.db
      .update(devices)
      .set({ name })
      .where(and(eq(devices.userId, userId), eq(devices.id, id), isNull(devices.revokedAt)))
      .returning()
      .get();
  }

  revoke(userId: string, id: string, at: string, tx: DbOrTx = this.db): boolean {
    return (
      tx
        .update(devices)
        .set({ revokedAt: at })
        .where(and(eq(devices.userId, userId), eq(devices.id, id), isNull(devices.revokedAt)))
        .run().changes > 0
    );
  }

  revokeAll(tx: DbOrTx, userId: string, at: string): void {
    tx.update(devices)
      .set({ revokedAt: at })
      .where(and(eq(devices.userId, userId), isNull(devices.revokedAt)))
      .run();
  }

  revokeAllExcept(tx: DbOrTx, userId: string, keepDeviceId: string, at: string): void {
    tx.update(devices)
      .set({ revokedAt: at })
      .where(
        and(eq(devices.userId, userId), ne(devices.id, keepDeviceId), isNull(devices.revokedAt)),
      )
      .run();
  }

  touch(id: string, lastSeenAt: string, clientVersion: string): void {
    this.db.update(devices).set({ lastSeenAt, clientVersion }).where(eq(devices.id, id)).run();
  }
}
