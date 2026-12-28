import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  Controller,
  Delete,
  Get,
  Inject,
  Put,
  Query,
  Req,
  Res,
  type OnApplicationShutdown,
} from "@nestjs/common";
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { type Request, type Response } from "express";
import { z } from "zod";
import { Ffmpeg, LOCAL_ONLY } from "../audio/ffmpeg.js";
import { Auth, type AuthContext } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { MeSchema, type Me } from "../auth/auth.schemas.js";
import { AuthService } from "../auth/auth.service.js";
import { ApiError, ApiErrors } from "../common/api-error.js";
import { Disk } from "../common/disk.js";
import { CONFIG, type Config } from "../config/config.js";

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_PIXELS = 50_000_000;
const SIZES = { sm: 800, lg: 2400 } as const;
const SizeQuery = z.strictObject({ size: z.enum(["sm", "lg"]) });

const storageFull = (): ApiError => new ApiError(507, "storage.full", "The server's disk is full.");
const stopping = (): ApiError => new ApiError(503, "server.stopping", "The server is stopping.");

/** The only formats accepted, recognised from the bytes, never from a header or a name. */
function sniff(head: Buffer): "jpeg_pipe" | "png_pipe" | undefined {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg_pipe";
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return "png_pipe";
  return undefined;
}

/**
 * The user's personal background image. The upload is untrusted, so ffmpeg is
 * told exactly what it is (no format guessing), may only read that one file, and the
 * result is a fresh JPEG without any metadata (no EXIF, no GPS). Clients send an image
 * that is already upright: the server does not interpret EXIF orientation.
 */
@ApiTags("me")
@Controller("me/background")
@Authed()
export class BackgroundController implements OnApplicationShutdown {
  /**
   * One image is decoded at a time across the server: a few large uploads at once would
   * otherwise run their decodes side by side. So one ffmpeg serves them all.
   */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly ffmpeg = new Ffmpeg();
  /**
   * Set at shutdown. Killing the ffmpeg that runs ends only that one: an upload waiting for
   * its turn would start another that nothing kills, and the killed one would be answered
   * as an unreadable image.
   */
  private stopped = false;

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly auth: AuthService,
    private readonly disk: Disk,
  ) {}

  onApplicationShutdown(): void {
    this.stopped = true;
    this.ffmpeg.kill();
  }

  private oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const guarded = (): Promise<T> => (this.stopped ? Promise.reject(stopping()) : work());
    const turn = this.queue.then(guarded, guarded);
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private dir(userId: string): string {
    return join(this.config.dataDir, "users", userId);
  }

  @Put()
  @ApiOperation({
    operationId: "setBackground",
    summary: "Upload a JPEG or PNG as the personal background. Re-encoded without metadata.",
  })
  @ApiConsumes("image/jpeg", "image/png")
  @ApiBody({ schema: { type: "string", format: "binary" } })
  @ApiOkResponse({ standardSchema: MeSchema })
  @ApiErrors(413, 415, 422, 503, 507)
  async set(@Auth() auth: AuthContext, @Req() req: Request): Promise<Me> {
    const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!type.startsWith("image/") && type !== "application/octet-stream") {
      req.resume();
      throw new ApiError(415, "image.unsupported", "Send a JPEG or a PNG.");
    }
    // The upload, and the two sizes made from it.
    const declared = Number(req.headers["content-length"] ?? 0);
    if (!this.disk.hasRoomFor(Math.min(declared, MAX_BYTES) * 3)) {
      req.resume();
      throw storageFull();
    }
    const dir = this.dir(auth.userId);
    mkdirSync(dir, { recursive: true });
    // Every name carries its own id: two uploads at once never touch each other's files.
    const job = randomUUID();
    const input = join(dir, `upload-${job}.tmp`);
    const made: string[] = [];
    let bytes = 0;
    let head = Buffer.alloc(0);
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) {
          done(new ApiError(413, "image.too_large", "Images can be at most 15 MB."));
          return;
        }
        if (head.length < 8) head = Buffer.concat([head, chunk]).subarray(0, 8);
        done(null, chunk);
      },
    });
    try {
      try {
        await pipeline(req, meter, createWriteStream(input));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw storageFull();
        throw error;
      }
      if (!this.disk.hasRoomFor(bytes * 2)) throw storageFull();
      const format = sniff(head);
      if (format === undefined)
        throw new ApiError(415, "image.unsupported", "Send a JPEG or a PNG.");

      await this.oneAtATime(async () => {
        const run: Ffmpeg["run"] = async (...args) => {
          const result = await this.ffmpeg.run(...args);
          if (this.stopped) throw stopping();
          return result;
        };
        const base = ["-v", "error", ...LOCAL_ONLY, "-f", format];
        const probe = await run(
          [...base, "-show_entries", "stream=width,height", "-of", "csv=p=0", input],
          15_000,
          "ffprobe",
        );
        const [width, height] = probe.stdout.trim().split(",").map(Number);
        if (probe.code !== 0 || !width || !height)
          throw new ApiError(422, "image.unreadable", "That image could not be read.");
        if (width * height > MAX_PIXELS)
          throw new ApiError(413, "image.too_large", "That image has too many pixels.");

        for (const [name, edge] of Object.entries(SIZES)) {
          const out = join(dir, `background-${name}.jpg`);
          const tmp = `${out}.${job}.tmp`;
          made.push(tmp);
          const result = await run(
            [
              ...base,
              "-i",
              input,
              "-frames:v",
              "1",
              "-map_metadata",
              "-1",
              "-vf",
              `scale=w='min(${edge},iw)':h='min(${edge},ih)':force_original_aspect_ratio=decrease`,
              "-q:v",
              "4",
              "-f",
              "mjpeg",
              "-y",
              tmp,
            ],
            30_000,
          );
          if (result.code !== 0)
            throw new ApiError(422, "image.unreadable", "That image could not be read.");
        }
        // Both sizes replace the old ones together, still in this upload's turn.
        for (const name of Object.keys(SIZES)) {
          const out = join(dir, `background-${name}.jpg`);
          renameSync(`${out}.${job}.tmp`, out);
        }
      });
    } finally {
      rmSync(input, { force: true });
      for (const tmp of made) rmSync(tmp, { force: true });
    }
    return this.auth.setBackgroundVersion(auth, "bump");
  }

  @Get()
  @ApiOperation({
    operationId: "getBackground",
    summary: "The background image in one of two sizes.",
  })
  @ApiResponse({
    status: 200,
    content: { "image/jpeg": { schema: { type: "string", format: "binary" } } },
  })
  @ApiErrors(404)
  get(
    @Auth() auth: AuthContext,
    @Query({ schema: SizeQuery }) query: z.infer<typeof SizeQuery>,
    @Res() res: Response,
  ): void {
    const file = join(this.dir(auth.userId), `background-${query.size}.jpg`);
    if (!existsSync(file)) throw new ApiError(404, "not_found", "No background image is set.");
    res.sendFile(file, {
      // The data folder may lie under one, such as ~/.diary.
      dotfiles: "allow",
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-cache" },
    });
  }

  @Delete()
  @ApiOperation({ operationId: "deleteBackground" })
  @ApiOkResponse({ standardSchema: MeSchema })
  delete(@Auth() auth: AuthContext): Me {
    for (const name of Object.keys(SIZES))
      rmSync(join(this.dir(auth.userId), `background-${name}.jpg`), { force: true });
    return this.auth.setBackgroundVersion(auth, "clear");
  }
}
