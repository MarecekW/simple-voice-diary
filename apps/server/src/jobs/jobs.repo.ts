import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, eq, lt, lte, min, ne, sql } from "drizzle-orm";
import { Ids } from "../common/ids.js";
import { DB, type Db, type DbOrTx } from "../db/database.js";
import { jobs } from "../db/schema.js";

export type JobRow = typeof jobs.$inferSelect;
export type JobType = JobRow["type"];

@Injectable()
export class JobsRepo {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ids: Ids,
  ) {}

  /** Queues a job. A live job of the same type for the same entry already covers it. */
  enqueue(
    tx: DbOrTx,
    job: { type: JobType; entryId: string; userId: string; payload?: unknown; now: string },
  ): void {
    tx.insert(jobs)
      .values({
        id: this.ids.uuid(),
        type: job.type,
        entryId: job.entryId,
        userId: job.userId,
        payload: JSON.stringify(job.payload ?? {}),
        runAfter: job.now,
        createdAt: job.now,
        updatedAt: job.now,
      })
      .onConflictDoNothing()
      .run();
  }

  /** Atomically takes the oldest due job, or returns undefined. */
  claim(now: string): JobRow | undefined {
    const next = this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.status, "queued"), lte(jobs.runAfter, now)))
      .orderBy(asc(jobs.createdAt))
      .limit(1);
    return this.db
      .update(jobs)
      .set({
        status: "running",
        lockedAt: now,
        updatedAt: now,
        attempts: sql`${jobs.attempts} + 1`,
      })
      .where(and(eq(jobs.status, "queued"), eq(jobs.id, next)))
      .returning()
      .get();
  }

  finish(id: string, now: string): void {
    this.db
      .update(jobs)
      .set({ status: "done", lockedAt: null, updatedAt: now })
      .where(eq(jobs.id, id))
      .run();
  }

  retry(id: string, error: string, runAfter: string, now: string): void {
    this.db
      .update(jobs)
      .set({ status: "queued", lockedAt: null, lastError: error, runAfter, updatedAt: now })
      .where(eq(jobs.id, id))
      .run();
  }

  /** Back in the queue for later, the attempt it was claimed with given back. */
  postpone(id: string, error: string, runAfter: string, now: string): void {
    this.db
      .update(jobs)
      .set({
        status: "queued",
        lockedAt: null,
        lastError: error,
        runAfter,
        updatedAt: now,
        attempts: sql`max(${jobs.attempts} - 1, 0)`,
      })
      .where(eq(jobs.id, id))
      .run();
  }

  fail(id: string, error: string, now: string): void {
    this.db
      .update(jobs)
      .set({ status: "failed", lockedAt: null, lastError: error, updatedAt: now })
      .where(eq(jobs.id, id))
      .run();
  }

  /** After a restart every `running` job is stale: there is only one process. */
  resetRunning(now: string): number {
    return this.db
      .update(jobs)
      .set({ status: "queued", lockedAt: null, updatedAt: now })
      .where(eq(jobs.status, "running"))
      .run().changes;
  }

  /**
   * Forgets finished jobs. Failed ones stay: the admin page counts them, and `lastError` is
   * the only record of why an entry's audio could not be processed.
   */
  deleteDoneBefore(cutoff: string): void {
    this.db
      .delete(jobs)
      .where(and(eq(jobs.status, "done"), lt(jobs.updatedAt, cutoff)))
      .run();
  }

  /** Used by purge: the entry's other jobs (a pending conversion) no longer matter. */
  deleteOtherJobsForEntry(tx: DbOrTx, entryId: string, exceptJobId: string): void {
    tx.delete(jobs)
      .where(and(eq(jobs.entryId, entryId), ne(jobs.id, exceptJobId)))
      .run();
  }

  stats(): { queued: number; running: number; failed: number; oldestQueuedAt: string | null } {
    const by = (status: JobRow["status"]): number =>
      this.db.select({ n: count() }).from(jobs).where(eq(jobs.status, status)).get()?.n ?? 0;
    const oldest =
      this.db
        .select({ at: min(jobs.createdAt) })
        .from(jobs)
        .where(eq(jobs.status, "queued"))
        .get()?.at ?? null;
    return {
      queued: by("queued"),
      running: by("running"),
      failed: by("failed"),
      oldestQueuedAt: oldest,
    };
  }
}
