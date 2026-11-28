import { Injectable } from "@nestjs/common";
import { Clock } from "../common/clock.js";
import { type Tx } from "../db/database.js";
import { changes } from "../db/schema.js";

export type ChangedEntity = "entry" | "tag" | "settings";

/**
 * The only writer of the sync log. Takes a transaction, never the database, so a change
 * row can only be written together with the change it describes. With SQLite's
 * single writer this makes log order equal commit order.
 */
@Injectable()
export class ChangeLog {
  constructor(private readonly clock: Clock) {}

  record(tx: Tx, userId: string, entity: ChangedEntity, entityId: string): void {
    tx.insert(changes).values({ userId, entity, entityId, createdAt: this.clock.iso() }).run();
  }
}
