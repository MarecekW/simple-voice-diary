import { z } from "zod";

/** Nest's names, as documented, and pino's own. */
const LOG_LEVELS = [
  "error",
  "warn",
  "log",
  "debug",
  "verbose",
  "fatal",
  "info",
  "trace",
  "silent",
] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/**
 * Express "trust proxy" setting: `false`, `true`, a hop count, or a comma-separated list
 * of addresses/subnets. A bare number must become a number: Express reads the string "1"
 * as an IP address, not as "one hop".
 */
function parseTrustProxy(value: string): boolean | number | string {
  const v = value.trim().toLowerCase();
  if (v === "0" || v === "false") return false;
  if (v === "true") return true;
  if (/^\d+$/.test(v)) return Number(v);
  return value.trim();
}

/** The environment variables. Validated once at boot; an invalid value stops the server. */
const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().min(1).default("0.0.0.0"),
  DATA_DIR: z.string().min(1).default("/data"),
  TRUST_PROXY: z.string().default("0").transform(parseTrustProxy),
  TRASH_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).default(200),
  LOG_LEVEL: z.enum(LOG_LEVELS).default("log"),
});

export type Config = {
  port: number;
  host: string;
  dataDir: string;
  trustProxy: boolean | number | string;
  trashRetentionDays: number;
  maxUploadMb: number;
  /** Longest recording accepted. Not a setting: fixed for every server. */
  maxRecordingSeconds: number;
  logLevel: LogLevel;
};

/** Eight hours. Nobody speaks a diary entry longer; a longer upload is a bug or an attack. */
const MAX_RECORDING_SECONDS = 8 * 60 * 60;

/** "8 hours", for messages (tests use a limit of seconds). */
export const recordingLimitText = (seconds: number): string =>
  seconds % 3600 === 0 ? `${seconds / 3600} hours` : `${seconds} seconds`;

export const CONFIG = Symbol("CONFIG");

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // A variable set to the empty string (`FOO=` in a compose file) means "not set". Without
  // this, numeric settings would silently become 0: TRASH_RETENTION_DAYS= would purge at once.
  const set = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""),
  );
  const parsed = schema.safeParse(set);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join("\n")}`);
  }
  const e = parsed.data;
  return {
    port: e.PORT,
    host: e.HOST,
    dataDir: e.DATA_DIR,
    trustProxy: e.TRUST_PROXY,
    trashRetentionDays: e.TRASH_RETENTION_DAYS,
    maxUploadMb: e.MAX_UPLOAD_MB,
    maxRecordingSeconds: MAX_RECORDING_SECONDS,
    logLevel: e.LOG_LEVEL,
  };
}
