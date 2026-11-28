import { Disk } from "../common/disk.js";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { Clock } from "../common/clock.js";
import { CONFIG, recordingLimitText, type Config } from "../config/config.js";
import { DB, type Db } from "../db/database.js";
import { EntriesRepo } from "../entries/entries.repo.js";
import { JobRunner, PermanentJobError, WaitJobError, type JobHandler } from "../jobs/job-runner.js";
import { type JobRow } from "../jobs/jobs.repo.js";
import { ChangeLog } from "../sync/change-log.js";
import { Ffmpeg, LOCAL_ONLY, probeFormat } from "./ffmpeg.js";
import { AudioStorage } from "./storage.js";

type Payload = { sha256: string };

/** Largest accepted difference between the client's duration and the measured one. */
const tolerance = (ms: number): number => Math.max(2000, ms * 0.02);

/** What the standard format (64 kbps AAC in MP4) takes for this much audio, with room for the container. */
const storedBytes = (ms: number): number => Math.ceil((ms / 1000) * 8000 * 1.05) + 64 * 1024;

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * Turns an accepted upload into the stored `.m4a`, which every player can seek in and knows
 * the length of: remux ADTS without re-encoding, or re-encode anything else; then decode the
 * result once to prove it is sound and to measure duration and loudness. Never filters the
 * audio.
 */
@Injectable()
export class MediaJob implements JobHandler, OnModuleInit {
  private readonly ffmpeg = new Ffmpeg();
  private readonly logger = new Logger("Media");

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    private readonly runner: JobRunner,
    private readonly entries: EntriesRepo,
    private readonly storage: AudioStorage,
    private readonly changes: ChangeLog,
    private readonly clock: Clock,
    private readonly disk: Disk,
  ) {}

  onModuleInit(): void {
    this.runner.register("media", this);
    this.runner.onStop(() => this.ffmpeg.kill());
  }

  async run(job: JobRow): Promise<void> {
    const started = Date.now();
    const { sha256 } = JSON.parse(job.payload) as Payload;
    // Derived, not stored: a queued job survives the data directory being moved.
    const input = this.storage.acceptedUpload(job.userId, job.entryId, sha256);
    const current = this.entries.get(job.userId, job.entryId);
    // The entry was purged, or a newer upload replaced this one: nothing to do.
    if (current === undefined || current.purgedAt !== null || current.uploadSha256 !== sha256) {
      rmSync(input, { force: true });
      return;
    }
    if (!existsSync(input)) throw new PermanentJobError("The uploaded file is missing.");

    // The longest recording accepted, plus the tolerance a device's own measure gets. No
    // more than that is ever read, so a long file (hours of FLAC silence fit the size
    // limit) cannot hold the queue for long; one that reaches it is refused below.
    const limitMs = this.config.maxRecordingSeconds * 1000;
    const longestMs = limitMs + tolerance(limitMs);
    const readSeconds = ((longestMs + 1000) / 1000).toFixed(3);

    // 1. What is it? ADTS AAC (our clients' capture format) is remuxed without re-encoding;
    //    +discardcorrupt drops a frame cut off by a crash. Anything else is re-encoded to
    //    the standard format. No filters either way.
    const probed = await probeFormat(this.ffmpeg, input);
    const format = probed.format;
    if (format === "") throw new PermanentJobError("The upload is not audio that ffmpeg can read.");

    // A full disk is no fault of the recording: it waits for room. Room for a
    // copy of the upload, or for what a re-encode of its length makes (a small file at a
    // low bitrate grows), whichever is more.
    const outputBytes = storedBytes(Math.min(probed.durationMs ?? longestMs, longestMs + 1000));
    if (!this.disk.hasRoomFor(Math.max(statSync(input).size * 2, outputBytes)))
      throw new WaitJobError("The disk is full.");

    const target = this.storage.stored(job.userId, job.entryId);
    const tmp = `${target}.tmp`;
    mkdirSync(dirname(target), { recursive: true });
    rmSync(tmp, { force: true });

    const convert =
      format === "aac"
        ? [
            "-v",
            "error",
            ...LOCAL_ONLY,
            "-fflags",
            "+discardcorrupt",
            "-t",
            readSeconds,
            "-f",
            "aac",
            "-i",
            input,
            "-c:a",
            "copy",
          ]
        : [
            "-v",
            "error",
            ...LOCAL_ONLY,
            "-t",
            readSeconds,
            "-f",
            format,
            "-i",
            input,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "48000",
            "-c:a",
            "aac",
            "-b:a",
            "64k",
          ];
    const converted = await this.ffmpeg.run([
      ...convert,
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      "-y",
      tmp,
    ]);
    if (converted.code === null) {
      rmSync(tmp, { force: true });
      throw new Error("ffmpeg was interrupted."); // killed by a signal: worth another attempt
    }
    if (converted.code !== 0 && /No space left on device/i.test(converted.stderr)) {
      rmSync(tmp, { force: true });
      throw new WaitJobError("The disk is full.");
    }
    if (converted.code !== 0 || !existsSync(tmp) || statSync(tmp).size === 0) {
      rmSync(tmp, { force: true });
      throw new PermanentJobError(
        `Could not convert the upload: ${converted.stderr.trim().split("\n").at(-1) ?? "unknown error"}`,
      );
    }

    // 2. Decode the result once: integrity, duration (decoded samples) and loudness.
    const check = await this.ffmpeg.run([
      "-nostats",
      "-loglevel",
      "level+info",
      ...LOCAL_ONLY,
      "-f",
      "mov",
      "-i",
      tmp,
      "-af",
      "ebur128=framelog=verbose",
      "-f",
      "s16le",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-",
    ]);
    const decodeErrors = check.stderr.split("\n").filter((line) => /\[(error|fatal)\]/.test(line));
    if (check.code !== 0 || decodeErrors.length > 0) {
      rmSync(tmp, { force: true });
      throw new Error(
        `The converted file does not decode cleanly: ${decodeErrors[0] ?? `exit ${check.code}`}`,
      );
    }
    const durationMs = Math.round((check.stdoutBytes / 2 / 48000) * 1000);
    const lufsText = [...check.stderr.matchAll(/I:\s+(-?\d+(?:\.\d+)?) LUFS/g)].at(-1)?.[1];
    const loudness = lufsText === undefined ? null : Number(lufsText);

    if (durationMs === 0) {
      rmSync(tmp, { force: true });
      throw new PermanentJobError("The upload contains no audio.");
    }
    if (durationMs > longestMs) {
      rmSync(tmp, { force: true });
      throw new PermanentJobError(
        `The recording is longer than ${recordingLimitText(this.config.maxRecordingSeconds)}.`,
      );
    }
    // What decodes cleanly is the recording. A recording recovered after a crash is
    // shorter than the client meant it to be; keeping it is the whole point.
    // A large difference is logged for the operator, never treated as a failure.
    const claimed = current.uploadDurationMs ?? durationMs;
    if (Math.abs(durationMs - claimed) > tolerance(claimed)) {
      this.logger.warn(
        { event: "media.length_mismatch", entryId: job.entryId, durationMs, claimedMs: claimed },
        "Stored audio differs in length from what the device reported",
      );
    }

    const size = statSync(tmp).size;
    const storedSha = await sha256File(tmp);
    renameSync(tmp, target);

    // 3. Record the result, unless the entry changed under us meanwhile.
    const now = this.clock.iso();
    const recorded = this.db.transaction(
      (tx) => {
        const row = this.entries.get(job.userId, job.entryId, tx);
        if (row === undefined || row.purgedAt !== null || row.uploadSha256 !== sha256) return false;
        this.entries.update(tx, job.userId, job.entryId, {
          audioStatus: "ready",
          audioDurationMs: durationMs,
          audioLoudnessLufs: loudness !== null && Number.isFinite(loudness) ? loudness : null,
          audioSize: size,
          audioSha256: storedSha,
          version: row.version + 1,
          updatedAt: now,
        });
        this.changes.record(tx, job.userId, "entry", job.entryId);
        return true;
      },
      { behavior: "immediate" },
    );
    if (!recorded) rmSync(target, { force: true });
    this.logger.log(
      {
        event: "media.converted",
        userId: job.userId,
        entryId: job.entryId,
        path: format === "aac" ? "copy" : "encode",
        format,
        bytesIn: statSync(input).size,
        bytesOut: size,
        durationMs,
        loudness,
        elapsedMs: Date.now() - started,
      },
      "Audio converted",
    );
    // Only now, with the result verified and recorded, may the upload go.
    rmSync(input, { force: true });
  }

  onFailed(job: JobRow): void {
    const { sha256 } = JSON.parse(job.payload) as Payload;
    const now = this.clock.iso();
    this.db.transaction(
      (tx) => {
        const row = this.entries.get(job.userId, job.entryId, tx);
        if (row === undefined || row.purgedAt !== null || row.uploadSha256 !== sha256) return;
        // Only an entry still waiting for this conversion. A job re-run after its result
        // was already recorded must never turn finished audio into "failed".
        if (row.audioStatus !== "processing") return;
        this.entries.update(tx, job.userId, job.entryId, {
          audioStatus: "failed",
          version: row.version + 1,
          updatedAt: now,
        });
        this.changes.record(tx, job.userId, "entry", job.entryId);
      },
      { behavior: "immediate" },
    );
  }
}
