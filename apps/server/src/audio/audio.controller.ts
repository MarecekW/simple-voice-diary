import { Disk } from "../common/disk.js";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { Controller, Get, Inject, Logger, Param, Put, Req, Res } from "@nestjs/common";
import {
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { type Request, type Response } from "express";
import { z } from "zod";
import { AllowReadOnly, Auth, type AuthContext } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { ApiError, ApiErrors } from "../common/api-error.js";
import { Clock } from "../common/clock.js";
import { CONFIG, recordingLimitText, type Config } from "../config/config.js";
import { DB, type Db } from "../db/database.js";
import { EntriesRepo } from "../entries/entries.repo.js";
import { EntryId, EntryResultSchema } from "../entries/entries.schemas.js";
import { JobsRepo } from "../jobs/jobs.repo.js";
import { ChangeLog } from "../sync/change-log.js";
import { AudioStorage } from "./storage.js";

type EntryResult = z.infer<typeof EntryResultSchema>;

const gone = (): ApiError => new ApiError(409, "entry.deleted", "This entry is deleted for good.");
const notFound = (): ApiError => new ApiError(404, "not_found", "No such entry.");

/** How much of an upload is written between two looks at the disk. */
const LOOK_BYTES = 8 * 1024 * 1024;
const diskFull = (): ApiError => new ApiError(507, "storage.full", "The server's disk is full.");

@ApiTags("audio")
@Controller("entries")
@Authed()
export class AudioController {
  private readonly logger = new Logger("Audio");

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    private readonly entries: EntriesRepo,
    private readonly storage: AudioStorage,
    private readonly jobs: JobsRepo,
    private readonly changes: ChangeLog,
    private readonly clock: Clock,
    private readonly disk: Disk,
  ) {}

  @Put(":id/audio")
  @ApiOperation({
    operationId: "uploadEntryAudio",
    summary:
      "Upload an entry's recording as a raw body. Idempotent for the same content; accepted again after a failed conversion.",
  })
  @ApiConsumes("audio/aac")
  @ApiBody({ schema: { type: "string", format: "binary" } })
  @ApiHeader({
    name: "X-Content-SHA256",
    required: true,
    description: "Lower-case hex SHA-256 of the body.",
  })
  @ApiHeader({
    name: "X-Duration-Ms",
    required: true,
    schema: { type: "integer" },
    description: "Length of the recording as the client measured it.",
  })
  @ApiOkResponse({ standardSchema: EntryResultSchema })
  @ApiErrors(404, 409, 413, 415, 422, 507)
  async upload(
    @Auth() auth: AuthContext,
    @Param("id", { schema: EntryId }) id: string,
    @Req() req: Request,
  ): Promise<EntryResult> {
    const sha256 = String(req.headers["x-content-sha256"] ?? "").toLowerCase();
    const durationHeader = String(req.headers["x-duration-ms"] ?? "");
    const durationMs = /^\d{1,12}$/.test(durationHeader) ? Number(durationHeader) : Number.NaN;
    if (!/^[0-9a-f]{64}$/.test(sha256) || !Number.isInteger(durationMs) || durationMs < 0) {
      throw new ApiError(
        400,
        "request.invalid",
        "X-Content-SHA256 (hex) and X-Duration-Ms (integer) are required.",
      );
    }
    // Only a recording is read here; a JSON body would have been taken by the body parser.
    const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!type.startsWith("audio/") && type !== "application/octet-stream") {
      req.resume();
      throw new ApiError(
        415,
        "audio.unsupported_type",
        "Send the recording with Content-Type audio/aac.",
      );
    }
    const maxBytes = this.config.maxUploadMb * 1024 * 1024;
    const tooLarge = (): ApiError =>
      new ApiError(
        413,
        "audio.too_large",
        `Recordings can be at most ${this.config.maxUploadMb} MB.`,
      );
    const length = Number(req.headers["content-length"] ?? 0);
    // The apps stop recording before the limit; only another client can claim more. A
    // recording recovered after a crash has its length estimated, which may run high: a
    // tenth more is let through, and the media job measures the audio itself and refuses one
    // that really is longer.
    if (durationMs > this.config.maxRecordingSeconds * 1000 * 1.1) {
      req.resume();
      throw new ApiError(
        413,
        "audio.too_long",
        `Recordings can be at most ${recordingLimitText(this.config.maxRecordingSeconds)} long.`,
      );
    }
    if (length > maxBytes) {
      req.resume();
      throw tooLarge();
    }
    // Refused before it is read when it would leave the disk under its reserve: the
    // client keeps the recording and sends it again later.
    if (!this.disk.hasRoomFor(length)) {
      req.resume();
      throw diskFull();
    }

    // Decide what we can before reading a possibly large body. When we answer without
    // reading it, the body is discarded so the connection is not left half-read.
    try {
      const before = this.ownEntry(auth.userId, id);
      const settled = this.alreadyAccepted(
        auth.userId,
        id,
        before.uploadSha256,
        before.audioStatus,
        sha256,
      );
      if (settled !== undefined) {
        req.resume();
        return settled;
      }
    } catch (error) {
      req.resume();
      throw error;
    }

    // Stream to a unique temporary file while hashing and counting.
    const part = join(this.storage.uploadsDir(), `${id}.${randomUUID()}.part`);
    const hash = createHash("sha256");
    let bytes = 0;
    let nextLook = 0;
    const hasRoom = (): boolean => this.disk.hasRoomFor(0);
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          done(tooLarge());
          return;
        }
        // Looked at on the way too: the length may not have been given, and other uploads may
        // be filling the disk at the same time.
        if (bytes > nextLook) {
          nextLook = bytes + LOOK_BYTES;
          if (!hasRoom()) {
            done(diskFull());
            return;
          }
        }
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(req, meter, createWriteStream(part));
    } catch (error) {
      rmSync(part, { force: true });
      if (error instanceof ApiError) throw error;
      if ((error as NodeJS.ErrnoException).code === "ENOSPC") {
        throw diskFull();
      }
      // The client went away mid-upload. Nothing was recorded and nobody is listening for
      // the answer; this is routine on a phone, not a server error.
      throw new ApiError(400, "request.aborted", "The upload was interrupted.");
    }
    if (hash.digest("hex") !== sha256) {
      rmSync(part, { force: true });
      throw new ApiError(
        422,
        "audio.hash_mismatch",
        "The upload does not match its checksum. Send it again.",
      );
    }

    // Rename to a content-addressed name BEFORE recording it: two uploads with different
    // content can then never leave one's file behind under the other's hash.
    const accepted = this.storage.acceptedUpload(auth.userId, id, sha256);
    mkdirSync(dirname(accepted), { recursive: true });
    renameSync(part, accepted);

    const now = this.clock.iso();
    try {
      const { result, orphan } = this.db.transaction(
        (tx) => {
          const row = this.entries.get(auth.userId, id, tx);
          if (row === undefined) throw notFound();
          if (row.purgedAt !== null) throw gone();
          const raced = this.alreadyAccepted(
            auth.userId,
            id,
            row.uploadSha256,
            row.audioStatus,
            sha256,
          );
          if (raced !== undefined) {
            // The same content was accepted while we were reading. If its conversion has
            // already finished, the file we just renamed into place is a leftover copy.
            return { result: raced, orphan: row.audioStatus === "ready" };
          }
          this.entries.update(tx, auth.userId, id, {
            uploadSha256: sha256,
            uploadDurationMs: durationMs,
            audioStatus: "processing",
            version: row.version + 1,
            updatedAt: now,
          });
          this.jobs.enqueue(tx, {
            type: "media",
            entryId: id,
            userId: auth.userId,
            payload: { sha256 },
            now,
          });
          this.changes.record(tx, auth.userId, "entry", id);
          return { result: { entry: this.snapshot(auth.userId, id, tx) }, orphan: false };
        },
        { behavior: "immediate" },
      );
      if (orphan) rmSync(accepted, { force: true });
      this.logger.log(
        { event: "audio.upload_accepted", userId: auth.userId, entryId: id, bytes, durationMs },
        "Audio accepted",
      );
      return result;
    } catch (error) {
      // Lost a race or the entry went away: our file is not the accepted one.
      const row = this.entries.get(auth.userId, id);
      if (row === undefined || row.purgedAt !== null || row.uploadSha256 !== sha256)
        rmSync(accepted, { force: true });
      throw error;
    }
  }

  @Get(":id/audio")
  @AllowReadOnly()
  @ApiOperation({
    operationId: "downloadEntryAudio",
    summary: "The stored .m4a. Supports HTTP Range.",
  })
  @ApiResponse({
    status: 200,
    description: "The audio file.",
    content: { "audio/mp4": { schema: { type: "string", format: "binary" } } },
  })
  @ApiResponse({
    status: 206,
    description: "A byte range of the audio file.",
    content: { "audio/mp4": { schema: { type: "string", format: "binary" } } },
  })
  @ApiErrors(404, 409)
  download(
    @Auth() auth: AuthContext,
    @Param("id", { schema: EntryId }) id: string,
    @Res() res: Response,
  ): void {
    const row = this.ownEntry(auth.userId, id);
    const file = this.storage.stored(auth.userId, id);
    if (row.audioStatus !== "ready" || !existsSync(file)) {
      throw new ApiError(409, "audio.not_ready", "This entry's audio is not ready yet.", {
        audioStatus: row.audioStatus,
      });
    }
    res.sendFile(file, {
      // The data folder may lie under one, such as ~/.diary.
      dotfiles: "allow",
      headers: {
        "Content-Type": "audio/mp4",
        // An app that only reads is not ours to clean: what its browser kept would outlive its
        // sign-out.
        "Cache-Control": auth.readOnly
          ? "private, no-store"
          : "private, max-age=31536000, immutable",
      },
    });
  }

  private ownEntry(userId: string, id: string) {
    const row = this.entries.get(userId, id);
    // Another user's entry and a missing one look the same.
    if (row === undefined) throw notFound();
    if (row.purgedAt !== null) throw gone();
    return row;
  }

  /** The answer when this entry already has audio, or undefined when the upload should go ahead. */
  private alreadyAccepted(
    userId: string,
    id: string,
    acceptedSha: string | null,
    status: string,
    sha256: string,
  ): EntryResult | undefined {
    // After a failed conversion any upload is taken, so the client can try again.
    if (acceptedSha === null || status === "failed") return undefined;
    if (acceptedSha === sha256) return { entry: this.snapshot(userId, id) };
    throw new ApiError(409, "audio.exists", "This entry already has a different recording.");
  }

  private snapshot(
    userId: string,
    id: string,
    tx: Parameters<EntriesRepo["snapshot"]>[2] = this.db,
  ) {
    const snapshot = this.entries.snapshot(userId, id, tx);
    if (snapshot === undefined) throw notFound();
    return snapshot;
  }
}
