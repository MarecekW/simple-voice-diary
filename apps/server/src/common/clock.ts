import { Injectable } from "@nestjs/common";

/** The only source of "now" in application code, so tests can control time. */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }

  /** ISO-8601 UTC with milliseconds: the format of every timestamp we store and send. */
  iso(): string {
    return this.now().toISOString();
  }
}
