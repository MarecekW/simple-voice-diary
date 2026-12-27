import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, eq, inArray, max } from "drizzle-orm";
import { DB, type Db, type DbOrTx } from "../db/database.js";
import { appliedMutations, entries, entryTags, tags } from "../db/schema.js";
import { type Entry, type Tag } from "./entries.schemas.js";

export type EntryRow = typeof entries.$inferSelect;
export type TagRow = typeof tags.$inferSelect;
export type MutationOp = "put" | "delete" | "restore";

/**
 * Entries and tags. Every method takes the owning user first and filters by it, so a
 * caller cannot reach another user's data by passing an id. The one exception
 * is `owner`, which exists to answer "is this id taken by someone else".
 */
@Injectable()
export class EntriesRepo {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The user who owns this id, if any. Used only to refuse an id that is someone else's. */
  owner(id: string, tx: DbOrTx = this.db): string | undefined {
    return tx.select({ userId: entries.userId }).from(entries).where(eq(entries.id, id)).get()
      ?.userId;
  }

  get(userId: string, id: string, tx: DbOrTx = this.db): EntryRow | undefined {
    return tx
      .select()
      .from(entries)
      .where(and(eq(entries.userId, userId), eq(entries.id, id)))
      .get();
  }

  insert(tx: DbOrTx, row: typeof entries.$inferInsert): void {
    tx.insert(entries).values(row).run();
  }

  update(tx: DbOrTx, userId: string, id: string, set: Partial<typeof entries.$inferInsert>): void {
    tx.update(entries)
      .set(set)
      .where(and(eq(entries.userId, userId), eq(entries.id, id)))
      .run();
  }

  tagNames(userId: string, entryId: string, tx: DbOrTx = this.db): string[] {
    return tx
      .select({ name: entryTags.nameNorm })
      .from(entryTags)
      .where(and(eq(entryTags.userId, userId), eq(entryTags.entryId, entryId)))
      .orderBy(asc(entryTags.position), asc(entryTags.nameNorm))
      .all()
      .map((r) => r.name);
  }

  /** Puts a tag at the end of the entry's; one it has keeps its place. */
  addTag(tx: DbOrTx, userId: string, entryId: string, nameNorm: string): void {
    const last = tx
      .select({ position: max(entryTags.position) })
      .from(entryTags)
      .where(and(eq(entryTags.userId, userId), eq(entryTags.entryId, entryId)))
      .get();
    tx.insert(entryTags)
      .values({ entryId, userId, nameNorm, position: (last?.position ?? -1) + 1 })
      .onConflictDoNothing()
      .run();
  }

  /** Writes the places of the entry's tags: `names` are all of them, in their new order. */
  placeTags(tx: DbOrTx, userId: string, entryId: string, names: readonly string[]): void {
    names.forEach((name, position) => {
      tx.update(entryTags)
        .set({ position })
        .where(
          and(
            eq(entryTags.userId, userId),
            eq(entryTags.entryId, entryId),
            eq(entryTags.nameNorm, name),
          ),
        )
        .run();
    });
  }

  removeTag(tx: DbOrTx, userId: string, entryId: string, nameNorm: string): void {
    tx.delete(entryTags)
      .where(
        and(
          eq(entryTags.userId, userId),
          eq(entryTags.entryId, entryId),
          eq(entryTags.nameNorm, nameNorm),
        ),
      )
      .run();
  }

  removeAllTags(tx: DbOrTx, userId: string, entryId: string): void {
    tx.delete(entryTags)
      .where(and(eq(entryTags.userId, userId), eq(entryTags.entryId, entryId)))
      .run();
  }

  tagUseCount(userId: string, nameNorm: string, tx: DbOrTx = this.db): number {
    return (
      tx
        .select({ n: count() })
        .from(entryTags)
        .where(and(eq(entryTags.userId, userId), eq(entryTags.nameNorm, nameNorm)))
        .get()?.n ?? 0
    );
  }

  entryIdsWithTag(userId: string, nameNorm: string, tx: DbOrTx = this.db): string[] {
    return tx
      .select({ id: entryTags.entryId })
      .from(entryTags)
      .where(and(eq(entryTags.userId, userId), eq(entryTags.nameNorm, nameNorm)))
      .all()
      .map((r) => r.id);
  }

  tag(userId: string, nameNorm: string, tx: DbOrTx = this.db): TagRow | undefined {
    return tx
      .select()
      .from(tags)
      .where(and(eq(tags.userId, userId), eq(tags.nameNorm, nameNorm)))
      .get();
  }

  upsertTag(tx: DbOrTx, row: typeof tags.$inferInsert): void {
    tx.insert(tags)
      .values(row)
      .onConflictDoUpdate({
        target: [tags.userId, tags.nameNorm],
        set: { name: row.name, color: row.color, updatedAt: row.updatedAt },
      })
      .run();
  }

  deleteTag(tx: DbOrTx, userId: string, nameNorm: string): void {
    tx.delete(tags)
      .where(and(eq(tags.userId, userId), eq(tags.nameNorm, nameNorm)))
      .run();
  }

  /** What an already-applied mutation was applied to, or undefined if it is new. */
  appliedMutation(
    userId: string,
    mutationId: string,
    tx: DbOrTx = this.db,
  ): { entryId: string; op: string } | undefined {
    return tx
      .select({ entryId: appliedMutations.entryId, op: appliedMutations.op })
      .from(appliedMutations)
      .where(and(eq(appliedMutations.userId, userId), eq(appliedMutations.mutationId, mutationId)))
      .get();
  }

  recordMutation(
    tx: DbOrTx,
    userId: string,
    mutationId: string,
    entryId: string,
    op: MutationOp,
    at: string,
  ): void {
    tx.insert(appliedMutations)
      .values({ userId, mutationId, entryId, op, createdAt: at })
      .onConflictDoNothing()
      .run();
  }

  /**
   * Snapshots for several entries at once, for a pull page or the export, and which of them
   * are purged.
   */
  snapshots(
    userId: string,
    ids: string[],
    tx: DbOrTx = this.db,
  ): { entries: Map<string, Entry>; purged: Set<string> } {
    const out = { entries: new Map<string, Entry>(), purged: new Set<string>() };
    if (ids.length === 0) return out;
    const rows = tx
      .select()
      .from(entries)
      .where(and(eq(entries.userId, userId), inArray(entries.id, ids)))
      .all();
    const tagRows = tx
      .select()
      .from(entryTags)
      .where(and(eq(entryTags.userId, userId), inArray(entryTags.entryId, ids)))
      .orderBy(asc(entryTags.position), asc(entryTags.nameNorm))
      .all();
    const names = new Map<string, string[]>();
    for (const t of tagRows) {
      const list = names.get(t.entryId);
      if (list === undefined) names.set(t.entryId, [t.nameNorm]);
      else list.push(t.nameNorm);
    }
    for (const row of rows) {
      out.entries.set(row.id, toSnapshot(row, names.get(row.id) ?? []));
      if (row.purgedAt !== null) out.purged.add(row.id);
    }
    return out;
  }

  snapshot(userId: string, id: string, tx: DbOrTx = this.db): Entry | undefined {
    return this.snapshots(userId, [id], tx).entries.get(id);
  }
}

function toSnapshot(row: EntryRow, tagNames: string[]): Entry {
  return {
    id: row.id,
    pinnedAt: row.pinnedAt,
    pinnedTz: row.pinnedTz,
    pinnedLocalDate: row.pinnedLocalDate,
    recordedAt: row.recordedAt,
    recordedTz: row.recordedTz,
    title: row.title,
    note: row.note,
    tags: tagNames,
    deletedAt: row.deletedAt,
    audioStatus: row.audioStatus,
    audioDurationMs: row.audioDurationMs,
    audioSize: row.audioSize,
    audioSha256: row.audioSha256,
    audioLoudnessLufs: row.audioLoudnessLufs,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toTag(row: TagRow): Tag {
  return { name: row.nameNorm, displayName: row.name, color: row.color };
}
