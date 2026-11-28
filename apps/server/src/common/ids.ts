import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { v7 as uuidv7 } from "uuid";

/** Source of server-generated ids and secrets, so tests can make them predictable. */
@Injectable()
export class Ids {
  /** UUIDv7 for users, devices and jobs. Nothing orders by it or reads its timestamp. */
  uuid(): string {
    return uuidv7();
  }

  /** An opaque device token: 32 random bytes. Only its SHA-256 is stored. */
  token(): string {
    return randomBytes(32).toString("base64url");
  }

  /** A temporary password an admin can read out: 16 characters, no look-alikes. */
  temporaryPassword(): string {
    const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return Array.from(randomBytes(16), (b) => alphabet[b % alphabet.length]).join("");
  }
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
