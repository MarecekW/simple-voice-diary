import { Inject, Injectable, Logger } from "@nestjs/common";
import { ApiError } from "../common/api-error.js";
import { Clock } from "../common/clock.js";
import { LIMITS } from "../common/limits.js";
import { DB, type Db, type Tx } from "../db/database.js";
import { ChangeLog } from "../sync/change-log.js";
import { EntriesRepo, type EntryRow, type MutationOp } from "./entries.repo.js";
import { type Entry, type PutEntry } from "./entries.schemas.js";
import { normalizeTagName, tagDisplayName } from "./tag-names.js";

/** The calendar date of an instant in a time zone, as YYYY-MM-DD. Decides day membership. */
function localDate(instant: string, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

/** A device clock this far ahead of the server's is wrong. */
const CLOCK_AHEAD_MS = 24 * 60 * 60 * 1000;

const gone = (): ApiError =>
  new ApiError(409, "entry.deleted", "This entry is deleted. Drop pending changes to it.");
const notFound = (): ApiError => new ApiError(404, "not_found", "No such entry.");

/**
 * Entry writes. Every method is one immediate transaction that
 * checks, in order: already applied → someone else's id → gone → apply. The change-log
 * row and the idempotency record are written in the same transaction.
 */
@Injectable()
export class EntriesService {
  private readonly logger = new Logger("Entries");

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly repo: EntriesRepo,
    private readonly changes: ChangeLog,
    private readonly clock: Clock,
  ) {}

  put(userId: string, id: string, body: PutEntry): Entry {
    // What happened, for the log: names of fields, never their contents.
    let outcome:
      | { created: boolean; fields: string[]; tagsChanged: boolean; tagsReordered: boolean }
      | undefined;
    const entry = this.db.transaction(
      (tx) => {
        const applied = this.alreadyApplied(tx, userId, id, body.mutationId, "put");
        if (applied !== undefined) return applied;

        const row = this.ownRow(tx, userId, id);
        const now = this.clock.iso();
        const fields = body.fields ?? {};
        let changed = false;

        if (row === undefined) {
          const { pinnedAt, pinnedTz, recordedAt, recordedTz } = fields;
          // An id we have never seen, without what is needed to create it: for the client
          // this means the same as "deleted" (drop these edits). A resync re-push always
          // sends the full fields.
          if (
            pinnedAt === undefined ||
            pinnedTz === undefined ||
            recordedAt === undefined ||
            recordedTz === undefined
          )
            throw gone();
          this.repo.insert(tx, {
            id,
            userId,
            pinnedAt,
            pinnedTz,
            pinnedLocalDate: localDate(pinnedAt, pinnedTz),
            recordedAt,
            recordedTz,
            title: fields.title ?? null,
            note: fields.note ?? null,
            version: 1,
            createdAt: now,
            updatedAt: now,
          });
          changed = true;
        } else {
          if (row.purgedAt !== null || row.deletedAt !== null) throw gone();
          const set: Partial<EntryRow> = {};
          // Last write wins per field. recordedAt/recordedTz are set once and silently
          // ignored afterwards (a resync re-push sends them again).
          if (fields.pinnedAt !== undefined && fields.pinnedAt !== row.pinnedAt)
            set.pinnedAt = fields.pinnedAt;
          if (fields.pinnedTz !== undefined && fields.pinnedTz !== row.pinnedTz)
            set.pinnedTz = fields.pinnedTz;
          if (fields.title !== undefined && fields.title !== row.title) set.title = fields.title;
          if (fields.note !== undefined && fields.note !== row.note) set.note = fields.note;
          if (set.pinnedAt !== undefined || set.pinnedTz !== undefined) {
            set.pinnedLocalDate = localDate(
              set.pinnedAt ?? row.pinnedAt,
              set.pinnedTz ?? row.pinnedTz,
            );
          }
          if (Object.keys(set).length > 0) {
            this.repo.update(tx, userId, id, set);
            changed = true;
          }
        }

        const fieldsChanged = changed;
        const tagsChanged = this.applyTagDeltas(
          tx,
          userId,
          id,
          body.tagsAdd ?? [],
          body.tagsRemove ?? [],
          now,
        );
        const tagsReordered = this.applyTagOrder(tx, userId, id, body.tagsOrder ?? []);
        if (tagsChanged || tagsReordered) changed = true;
        outcome = {
          created: row === undefined,
          fields:
            row === undefined || !fieldsChanged
              ? []
              : (["pinnedAt", "pinnedTz", "title", "note"] as const).filter(
                  (key) => fields[key] !== undefined && fields[key] !== row[key],
                ),
          tagsChanged,
          tagsReordered,
        };

        // A mutation that changes nothing bumps no version and emits no change.
        if (changed && row !== undefined)
          this.repo.update(tx, userId, id, { version: row.version + 1, updatedAt: now });
        if (changed) this.changes.record(tx, userId, "entry", id);
        this.repo.recordMutation(tx, userId, body.mutationId, id, "put", now);
        return this.require(tx, userId, id);
      },
      { behavior: "immediate" },
    );
    this.logPut(userId, id, body, entry, outcome);
    return entry;
  }

  private logPut(
    userId: string,
    id: string,
    body: PutEntry,
    entry: Entry,
    outcome:
      | { created: boolean; fields: string[]; tagsChanged: boolean; tagsReordered: boolean }
      | undefined,
  ): void {
    const tags = {
      tagsAdded: body.tagsAdd?.length ?? 0,
      tagsRemoved: body.tagsRemove?.length ?? 0,
    };
    if (outcome === undefined) {
      this.logger.debug({ event: "entries.replayed", userId, entryId: id }, "Mutation replayed");
      return;
    }
    if (outcome.created) {
      this.logger.log({ event: "entries.created", userId, entryId: id, ...tags }, "Entry created");
      // An entry recorded offline and sent later is normal; one from the future is a
      // device clock that is wrong.
      const ahead = Date.parse(entry.recordedAt) - this.clock.now().getTime();
      if (ahead > CLOCK_AHEAD_MS) {
        this.logger.warn(
          { event: "entries.clock_ahead", userId, entryId: id, aheadMs: ahead },
          "An entry was recorded more than a day ahead of the server's clock",
        );
      }
      return;
    }
    if (outcome.fields.length === 0 && !outcome.tagsChanged && !outcome.tagsReordered) {
      this.logger.debug({ event: "entries.unchanged", userId, entryId: id }, "Nothing changed");
      return;
    }
    this.logger.log(
      {
        event: "entries.updated",
        userId,
        entryId: id,
        fields: outcome.fields,
        ...tags,
        tagsReordered: outcome.tagsReordered,
      },
      "Entry updated",
    );
  }

  /** Moves an entry to the trash. Deleting a trashed entry keeps the original time. */
  delete(userId: string, id: string, mutationId: string): Entry {
    return this.setDeleted(userId, id, mutationId, true);
  }

  restore(userId: string, id: string, mutationId: string): Entry {
    return this.setDeleted(userId, id, mutationId, false);
  }

  private setDeleted(userId: string, id: string, mutationId: string, deleted: boolean): Entry {
    const { entry, flipped } = this.db.transaction(
      (tx) => {
        const applied = this.alreadyApplied(
          tx,
          userId,
          id,
          mutationId,
          deleted ? "delete" : "restore",
        );
        if (applied !== undefined) return { entry: applied, flipped: false };
        const row = this.ownRow(tx, userId, id);
        if (row === undefined) throw notFound();
        if (row.purgedAt !== null) throw gone();
        const now = this.clock.iso();
        const flipped = (row.deletedAt !== null) !== deleted;
        if (flipped) {
          this.repo.update(tx, userId, id, {
            deletedAt: deleted ? now : null,
            version: row.version + 1,
            updatedAt: now,
          });
          this.changes.record(tx, userId, "entry", id);
        }
        this.repo.recordMutation(tx, userId, mutationId, id, deleted ? "delete" : "restore", now);
        return { entry: this.require(tx, userId, id), flipped };
      },
      { behavior: "immediate" },
    );
    if (flipped) {
      this.logger.log(
        { event: deleted ? "entries.deleted" : "entries.restored", userId, entryId: id },
        deleted ? "Entry moved to the trash" : "Entry restored",
      );
    }
    return entry;
  }

  /** If this mutation was already applied, the current entry; otherwise undefined. */
  private alreadyApplied(
    tx: Tx,
    userId: string,
    id: string,
    mutationId: string,
    op: MutationOp,
  ): Entry | undefined {
    const applied = this.repo.appliedMutation(userId, mutationId, tx);
    if (applied === undefined) return undefined;
    // The same id on another entry or for another operation is a client bug. Saying so is
    // better than answering "already done" for something that was never done.
    if (applied.entryId !== id || applied.op !== op) {
      throw new ApiError(
        422,
        "mutation.reused",
        "This mutationId was already used for a different change.",
      );
    }
    const row = this.repo.get(userId, id, tx);
    // The entry was purged since: the retry gets the same answer any later write gets.
    if (row === undefined || row.purgedAt !== null) throw gone();
    return this.require(tx, userId, id);
  }

  /** The caller's row for this id, or undefined if the id is free. Someone else's id is a 404. */
  private ownRow(tx: Tx, userId: string, id: string): EntryRow | undefined {
    const owner = this.repo.owner(id, tx);
    if (owner !== undefined && owner !== userId) throw notFound();
    return this.repo.get(userId, id, tx);
  }

  private require(tx: Tx, userId: string, id: string): Entry {
    const snapshot = this.repo.snapshot(userId, id, tx);
    if (snapshot === undefined) throw notFound();
    return snapshot;
  }

  /** Applies tag adds and removes as set operations. Returns whether the entry's tags changed. */
  private applyTagDeltas(
    tx: Tx,
    userId: string,
    entryId: string,
    add: string[],
    remove: string[],
    now: string,
  ): boolean {
    const before = new Set(this.repo.tagNames(userId, entryId, tx));
    let changed = false;
    for (const raw of add) {
      const name = normalizeTagName(raw);
      if (before.has(name)) continue;
      this.repo.addTag(tx, userId, entryId, name);
      before.add(name);
      changed = true;
      // A tag row appears on first use, with the display form of that first use.
      if (this.repo.tag(userId, name, tx) === undefined) {
        this.repo.upsertTag(tx, {
          userId,
          nameNorm: name,
          name: tagDisplayName(raw),
          color: null,
          updatedAt: now,
        });
        this.changes.record(tx, userId, "tag", name);
      }
    }
    for (const raw of remove) {
      const name = normalizeTagName(raw);
      if (!before.has(name)) continue;
      this.repo.removeTag(tx, userId, entryId, name);
      before.delete(name);
      changed = true;
      this.dropTagIfUnused(tx, userId, name);
    }
    if (before.size > LIMITS.tagsPerEntry) {
      throw new ApiError(
        422,
        "entry.too_many_tags",
        `An entry can have at most ${LIMITS.tagsPerEntry} tags.`,
      );
    }
    return changed;
  }

  /** Tells whether the order changed. */
  private applyTagOrder(tx: Tx, userId: string, entryId: string, order: string[]): boolean {
    if (order.length === 0) return false;
    const now = this.repo.tagNames(userId, entryId, tx);
    const named = order.map(normalizeTagName).filter((name) => now.includes(name));
    const next = [...new Set([...named, ...now])];
    if (next.every((name, i) => name === now[i])) return false;
    this.repo.placeTags(tx, userId, entryId, next);
    return true;
  }

  /** A tag row disappears with its last use (and its color with it). */
  dropTagIfUnused(tx: Tx, userId: string, nameNorm: string): void {
    if (this.repo.tagUseCount(userId, nameNorm, tx) > 0) return;
    if (this.repo.tag(userId, nameNorm, tx) === undefined) return;
    this.repo.deleteTag(tx, userId, nameNorm);
    this.changes.record(tx, userId, "tag", nameNorm);
  }
}
