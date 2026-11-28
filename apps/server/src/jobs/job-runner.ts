import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Clock } from "../common/clock.js";
import { JobsRepo, type JobRow, type JobType } from "./jobs.repo.js";

/** Thrown by a handler when retrying cannot help (bad input). The job fails at once. */
export class PermanentJobError extends Error {}

/**
 * Thrown by a handler when the job cannot run yet for a reason outside it (the disk is
 * full). The job waits and runs again, as often as it takes; the wait spends no attempt,
 * so a recording is never failed for want of space.
 */
export class WaitJobError extends Error {}

/** How long a job waits for room before it tries again. */
const WAIT_MS = 10 * 60_000;

export type JobHandler = {
  run(job: JobRow): Promise<void>;
  /** Called once when the job has failed for good. */
  onFailed?(job: JobRow, error: string): void;
};

export const JOB_RUNNER_OPTIONS = Symbol("JOB_RUNNER_OPTIONS");
export type JobRunnerOptions = { autoStart: boolean };

const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [10_000, 60_000];
const POLL_MS = 1000;

/**
 * Runs queued jobs one at a time in this process. Handlers register
 * themselves by type. Periodic work (purge scan, backups) hooks in through `everyTick`.
 */
@Injectable()
export class JobRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger("Jobs");
  private readonly handlers = new Map<JobType, JobHandler>();
  private readonly tickers: (() => void)[] = [];
  private readonly stoppers: (() => void)[] = [];
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<void> | undefined;
  private stopped = false;

  constructor(
    private readonly jobs: JobsRepo,
    private readonly clock: Clock,
    @Inject(JOB_RUNNER_OPTIONS) private readonly options: JobRunnerOptions,
  ) {}

  register(type: JobType, handler: JobHandler): void {
    this.handlers.set(type, handler);
  }

  /** Work to do on every poll, before jobs (cheap checks only). */
  everyTick(fn: () => void): void {
    this.tickers.push(fn);
  }

  /** Called on shutdown, to kill a child process a handler is waiting on. */
  onStop(fn: () => void): void {
    this.stoppers.push(fn);
  }

  onApplicationBootstrap(): void {
    const reset = this.jobs.resetRunning(this.clock.iso());
    if (reset > 0)
      this.logger.warn(
        { event: "job.requeued", count: reset },
        "Re-queued jobs that were running when the server stopped",
      );
    if (this.options.autoStart) this.schedule();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    for (const stop of this.stoppers) stop();
    await this.busy?.catch(() => undefined);
  }

  private schedule(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.busy = this.drain()
        .catch((error: unknown) =>
          this.logger.error({ event: "job.poll_failed", err: error }, "Job poll failed"),
        )
        .finally(() => this.schedule());
    }, POLL_MS);
  }

  /** Runs periodic work, then every job that is due now. Tests call this directly. */
  async drain(): Promise<void> {
    for (const tick of this.tickers) tick();
    for (;;) {
      if (this.stopped) return;
      const job = this.jobs.claim(this.clock.iso());
      if (job === undefined) return;
      await this.runOne(job);
    }
  }

  private async runOne(job: JobRow): Promise<void> {
    const handler = this.handlers.get(job.type);
    try {
      if (handler === undefined) throw new PermanentJobError(`No handler for job type ${job.type}`);
      await handler.run(job);
      if (this.stopped) return;
      this.jobs.finish(job.id, this.clock.iso());
    } catch (error) {
      // Shutting down kills the job's child process, which makes the job "fail". That is
      // not a failure: leave the job as it is, and the next boot puts it back in the queue.
      if (this.stopped) return;
      const message = error instanceof Error ? error.message : String(error);
      const now = this.clock.now();
      if (error instanceof WaitJobError) {
        this.logger.warn(
          { event: "job.waiting", type: job.type, entryId: job.entryId, err: error },
          `${job.type} job waits`,
        );
        this.jobs.postpone(
          job.id,
          message,
          new Date(now.getTime() + WAIT_MS).toISOString(),
          now.toISOString(),
        );
        return;
      }
      const backoff = BACKOFF_MS[job.attempts - 1];
      if (
        error instanceof PermanentJobError ||
        job.attempts >= MAX_ATTEMPTS ||
        backoff === undefined
      ) {
        this.logger.error(
          {
            event: "job.failed",
            type: job.type,
            entryId: job.entryId,
            attempts: job.attempts,
            err: error,
          },
          `${job.type} job failed`,
        );
        this.jobs.fail(job.id, message, now.toISOString());
        handler?.onFailed?.(job, message);
      } else {
        this.logger.warn(
          {
            event: "job.retry",
            type: job.type,
            entryId: job.entryId,
            attempts: job.attempts,
            err: error,
          },
          `${job.type} job failed, will retry`,
        );
        this.jobs.retry(
          job.id,
          message,
          new Date(now.getTime() + backoff).toISOString(),
          now.toISOString(),
        );
      }
    }
  }
}
