import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { and, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { AudioStorage } from "../audio/storage.js";
import { Clock } from "../common/clock.js";
import { CONFIG, type Config } from "../config/config.js";
import { DB, type Db } from "../db/database.js";
import { appliedMutations, entries } from "../db/schema.js";
import { EntriesRepo } from "../entries/entries.repo.js";
import { EntriesService } from "../entries/entries.service.js";
import { JobRunner, type JobHandler } from "../jobs/job-runner.js";
import { JobsRepo, type JobRow } from "../jobs/jobs.repo.js";
import { ChangeLog } from "../sync/change-log.js";

const DAY = 24 * 60 * 60 * 1000;
const SCAN_EVERY_MS = 10 * 60 * 1000;
const KEEP_BACKUPS = 14;
const KEEP_MUTATIONS_DAYS = 90;
const KEEP_DONE_JOBS_DAYS = 7;

/**
 * Periodic upkeep: purging the trash after the retention period, the nightly database
 * snapshot, and removing leftovers and old records. Runs inside the job runner's loop.
 */
@Injectable()
export class Housekeeping implements JobHandler, OnModuleInit {
  private readonly logger = new Logger("Housekeeping");
  private lastScan = 0;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    private readonly runner: JobRunner,
    private readonly jobs: JobsRepo,
    private readonly entries: EntriesRepo,
    private readonly entriesService: EntriesService,
    private readonly storage: AudioStorage,
    private readonly changes: ChangeLog,
    private readonly clock: Clock,
  ) {}

  onModuleInit(): void {
    this.runner.register("purge", this);
    this.runner.everyTick(() => {
      const sinceLast = this.clock.now().getTime() - this.lastScan;
      // A negative gap means the clock was set back; scan rather than wait for it to catch up.
      if (sinceLast >= 0 && sinceLast < SCAN_EVERY_MS) return;
      this.scan();
    });
  }

  /** Everything that is due. Cheap when nothing is. */
  scan(): void {
    this.lastScan = this.clock.now().getTime();
    this.enqueuePurges();
    this.pruneMutations();
    this.jobs.deleteDoneBefore(
      new Date(this.clock.now().getTime() - KEEP_DONE_JOBS_DAYS * DAY).toISOString(),
    );
    this.removeStaleUploads();
    if (this.config.dataDir !== ":memory:") this.snapshotDatabase();
  }

  private enqueuePurges(): void {
    const now = this.clock.now();
    const cutoff = new Date(now.getTime() - this.config.trashRetentionDays * DAY).toISOString();
    const due = this.db
      .select({ id: entries.id, userId: entries.userId })
      .from(entries)
      .where(
        and(isNotNull(entries.deletedAt), lte(entries.deletedAt, cutoff), isNull(entries.purgedAt)),
      )
      .all();
    for (const e of due)
      this.jobs.enqueue(this.db, {
        type: "purge",
        entryId: e.id,
        userId: e.userId,
        now: now.toISOString(),
      });
  }

  /** Purges one entry for good. The id stays behind as a tombstone so it can never be recreated. */
  async run(job: JobRow): Promise<void> {
    const now = this.clock.now();
    const cutoff = new Date(now.getTime() - this.config.trashRetentionDays * DAY).toISOString();
    const purged = this.db.transaction(
      (tx) => {
        const row = this.entries.get(job.userId, job.entryId, tx);
        // Restored (or already purged) since the job was queued: leave it alone.
        if (
          row === undefined ||
          row.purgedAt !== null ||
          row.deletedAt === null ||
          row.deletedAt > cutoff
        )
          return false;
        const tagNames = this.entries.tagNames(job.userId, job.entryId, tx);
        this.entries.removeAllTags(tx, job.userId, job.entryId);
        for (const name of tagNames) this.entriesService.dropTagIfUnused(tx, job.userId, name);
        this.entries.update(tx, job.userId, job.entryId, {
          purgedAt: now.toISOString(),
          title: null,
          note: null,
          version: row.version + 1,
          updatedAt: now.toISOString(),
        });
        this.jobs.deleteOtherJobsForEntry(tx, job.entryId, job.id);
        this.changes.record(tx, job.userId, "entry", job.entryId);
        return true;
      },
      { behavior: "immediate" },
    );
    // Files go after the commit: a crash before this leaves orphan files, never a live
    // entry without its audio.
    if (purged) {
      rmSync(this.storage.entryDir(job.userId, job.entryId), { recursive: true, force: true });
      this.logger.log(
        { event: "entries.purged", userId: job.userId, entryId: job.entryId },
        "Entry deleted for good after its time in the trash",
      );
    }
  }

  private pruneMutations(): void {
    const cutoff = new Date(this.clock.now().getTime() - KEEP_MUTATIONS_DAYS * DAY).toISOString();
    this.db.delete(appliedMutations).where(lt(appliedMutations.createdAt, cutoff)).run();
  }

  /**
   * Temp files abandoned by a dropped connection or a crash: audio uploads in progress, and
   * a background image being decoded (each named with its own id, so nothing replaces them).
   */
  private removeStaleUploads(): void {
    const cutoff = Date.now() - DAY;
    const sweep = (dir: string, stale: (name: string) => boolean): void => {
      if (!existsSync(dir)) return;
      for (const name of readdirSync(dir)) {
        const file = join(dir, name);
        if (stale(name) && statSync(file).mtimeMs < cutoff) rmSync(file, { force: true });
      }
    };
    sweep(join(this.config.dataDir, "uploads"), (name) => name.endsWith(".part"));
    const users = join(this.config.dataDir, "users");
    if (!existsSync(users)) return;
    for (const user of readdirSync(users))
      sweep(join(users, user), (name) => name.endsWith(".tmp"));
  }

  /** One snapshot per day, the newest 14 kept. */
  private snapshotDatabase(): void {
    const dir = join(this.config.dataDir, "backups");
    mkdirSync(dir, { recursive: true });
    const target = join(dir, `diary-${this.clock.iso().slice(0, 10)}.sqlite`);
    if (existsSync(target)) return;
    try {
      // VACUUM INTO refuses an existing file, so write under a temporary name and rename.
      rmSync(`${target}.tmp`, { force: true });
      this.db.run(sql`vacuum into ${`${target}.tmp`}`);
      renameSync(`${target}.tmp`, target);
      this.logger.log(
        { event: "backup.snapshot_written", bytes: statSync(target).size },
        "Database snapshot written",
      );
    } catch (error) {
      this.logger.error({ event: "backup.failed", err: error }, "Database snapshot failed");
      return;
    }
    const daily = readdirSync(dir)
      .filter((f) => /^diary-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f))
      .sort();
    for (const old of daily.slice(0, Math.max(0, daily.length - KEEP_BACKUPS)))
      rmSync(join(dir, old), { force: true });
  }
}
