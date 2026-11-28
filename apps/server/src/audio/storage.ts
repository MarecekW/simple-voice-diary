import { Inject, Injectable } from "@nestjs/common";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { CONFIG, type Config } from "../config/config.js";

/** Where audio lives under the data directory. */
@Injectable()
export class AudioStorage {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  /** In-flight uploads: `<entryId>.<requestId>.part`. */
  uploadsDir(): string {
    const dir = join(this.config.dataDir, "uploads");
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  entryDir(userId: string, entryId: string): string {
    return join(this.config.dataDir, "audio", userId, entryId);
  }

  /** An accepted upload, named by its content, waiting for the media job. */
  acceptedUpload(userId: string, entryId: string, sha256: string): string {
    return join(this.entryDir(userId, entryId), `upload-${sha256}.aac`);
  }

  /** The stored audio: what is kept, played and exported. */
  stored(userId: string, entryId: string): string {
    return join(this.entryDir(userId, entryId), "audio.m4a");
  }
}
