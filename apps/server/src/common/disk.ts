import { statfsSync } from "node:fs";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { CONFIG, type Config } from "../config/config.js";

/** Room kept free on the data disk: an upload that would leave less is refused, so the
 *  database, the nightly snapshot and the audio jobs always have space to work in. */
export const RESERVE_BYTES = 512 * 1024 * 1024;
/** From this share used, the server says it is getting full. */
const LOW_SHARE = 0.9;

export const StorageState = z.enum(["ok", "low", "full"]);
export type StorageState = z.infer<typeof StorageState>;

/** The data disk's free and total space. A class of its own so tests can fill the disk. */
@Injectable()
export class Disk {
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  space(): { freeBytes: number; totalBytes: number } {
    // statfs asks the filesystem; nothing walks the audio tree.
    const fs = statfsSync(this.config.dataDir);
    return { freeBytes: fs.bavail * fs.bsize, totalBytes: fs.blocks * fs.bsize };
  }

  /** Full: under the reserve. Low: nine tenths or more used. */
  state(): StorageState {
    const { freeBytes, totalBytes } = this.space();
    if (freeBytes < RESERVE_BYTES) return "full";
    if (totalBytes > 0 && 1 - freeBytes / totalBytes >= LOW_SHARE) return "low";
    return "ok";
  }

  /** Whether `bytes` more can be written and the reserve still be left. */
  hasRoomFor(bytes: number): boolean {
    return this.space().freeBytes - bytes >= RESERVE_BYTES;
  }
}
