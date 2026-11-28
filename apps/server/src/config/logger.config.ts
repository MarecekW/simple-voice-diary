import { randomUUID } from "node:crypto";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { type Params } from "nestjs-pino";
import { type DestinationStream, type LevelWithSilent } from "pino";
import { SERVER_VERSION } from "../version.js";
import { type Config, type LogLevel } from "./config.js";

/**
 * Structured JSON logs: one line per API request, domain events with a stable `event` name,
 * and never a diary's content (titles, notes, tag and person names, passwords, tokens,
 * hashes, bodies, headers, query strings).
 */

/** An inbound X-Request-Id is reused only when it looks like an id. */
const REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** Each LOG_LEVEL value as pino names it. */
const PINO_LEVEL: Record<LogLevel, LevelWithSilent> = {
  error: "error",
  warn: "warn",
  log: "info",
  debug: "debug",
  verbose: "trace",
  fatal: "fatal",
  info: "info",
  trace: "trace",
  silent: "silent",
};
export const pinoLevel = (level: LogLevel): LevelWithSilent => PINO_LEVEL[level];

type Req = IncomingMessage & {
  id?: unknown;
  /** Express's: the URL before a router took its prefix off. */
  originalUrl?: string;
  ip?: string;
  route?: { path?: string };
  auth?: { userId: string; deviceId: string };
};
type Res = ServerResponse & { locals?: { errorCode?: string } };

/** The path without its query string, which could carry anything. */
export function pathOf(url: string | undefined): string {
  if (url === undefined) return "";
  const q = url.indexOf("?");
  return q === -1 ? url : url.slice(0, q);
}

/** Asked every minute by every signed-in app: logged only at debug when they succeed. */
const POLLED = new Set(["/api/v1/sync/changes", "/api/v1/auth/me"]);

export function requestLevel(req: Req, res: Res, err?: Error): LevelWithSilent {
  const status = res.statusCode;
  if (err !== undefined || status >= 500 || status === 507) return "error";
  if (status === 403 || status === 429) return "warn";
  if (status < 300 && req.method === "GET" && POLLED.has(pathOf(req.originalUrl ?? req.url)))
    return "debug";
  return "info";
}

/**
 * Which errors may say what they are. Drizzle renders a failed statement with its values
 * ("Failed query: … params: …": titles, notes, hashes), and Node's JSON parse errors quote
 * their input: such a message is dropped, and only the kind and the driver's own code and
 * message (e.g. "SQLITE_BUSY: database is locked") are kept. Every other message loses
 * absolute paths (ffmpeg names its input file after the audio's hash) and long hex
 * strings. The stack keeps only its frames, which name the server's code: the header
 * before them repeats the message, every line of it.
 */
export function safeError(serialized: unknown): Record<string, unknown> {
  // pino-http hands the serializer pino's own rendering of the error, which keeps the
  // original as `raw`; called directly, it gets the error itself.
  const value = (serialized as { raw?: unknown } | null)?.raw ?? serialized;
  if (!(value instanceof Error)) return { type: typeof value };
  const out: Record<string, unknown> = { type: typeName(value) };
  if (!unsafeMessage(value)) out.message = scrub(value.message);
  const frames = stackFrames(value);
  if (frames.length > 0) out.stack = frames.join("\n");
  const cause = value.cause;
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    out.cause = {
      type: typeName(cause),
      ...(typeof code === "string" ? { code } : {}),
      ...(unsafeMessage(cause) ? {} : { message: scrub(cause.message) }),
    };
  }
  return out;
}

/** A subclass that does not set its name is still told apart (PermanentJobError). */
const typeName = (error: Error): string =>
  error.name === "Error" ? error.constructor.name : error.name;

function unsafeMessage(error: Error): boolean {
  const type = typeName(error);
  return (
    type === "DrizzleQueryError" ||
    type === "SyntaxError" ||
    error.message.startsWith("Failed query:") ||
    error.message.includes("params:")
  );
}

/** A V8 frame: `at fn (file:1:2)`, `at file:1:2`, `at async fn (…)`, `at new X (…)`. */
const FRAME =
  /^at (?:.+ \()?(?:file:\/\/|node:|\/|<anonymous>|native)[^\n]*:\d+:\d+\)?$|^at (?:.+ \()?(?:<anonymous>|native)\)?$/;

function stackFrames(error: Error): string[] {
  const stack = error.stack ?? "";
  // The header is "Name: message", and the message may run over many lines. Frames come
  // only after it, and only lines shaped like a frame are kept.
  const at = error.message === "" ? -1 : stack.indexOf(error.message);
  const rest = at === -1 ? stack : stack.slice(at + error.message.length);
  return rest
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => FRAME.test(line));
}

/** Absolute paths become `<path>`, 32+ hex characters become `<hex>`. */
export function scrub(text: string): string {
  return text
    .replace(/(?:\/[^\s/:'"()]+)+\/?/g, "<path>")
    .replace(/\b[0-9a-f]{32,}\b/gi, "<hex>")
    .slice(0, 500);
}

const requestMessage = (req: Req, res: Res): string =>
  `${req.method} ${pathOf(req.originalUrl ?? req.url)} ${res.writableEnded ? res.statusCode : "aborted"}`;

export function buildLoggerConfig(config: Config, stream?: DestinationStream): Params {
  const options = {
    level: pinoLevel(config.logLevel),
    // One container: the version and the process are all an operator needs on each line.
    base: { version: SERVER_VERSION, pid: process.pid },
    // Aggregators (Loki, Grafana) read the level as a word.
    formatters: { level: (label: string) => ({ level: label }) },
    genReqId: (req: IncomingMessage, res: ServerResponse): string => {
      const inbound = req.headers["x-request-id"];
      const candidate = Array.isArray(inbound) ? inbound[0] : inbound;
      const id = candidate !== undefined && REQUEST_ID.test(candidate) ? candidate : randomUUID();
      res.setHeader("X-Request-Id", id);
      return id;
    },
    customLogLevel: (req: Req, res: Res, err?: Error) => requestLevel(req, res, err),
    // pino-http gives a 5xx without an error a stand-in error of its own; the real one is
    // logged by the exception filter.
    customErrorObject: (
      _req: Req,
      res: Res,
      err: Error,
      val: Record<string, unknown>,
    ): Record<string, unknown> => {
      if (err.message !== `failed with status code ${res.statusCode}`) return val;
      const { err: _standIn, ...rest } = val;
      return rest;
    },
    // Called when the request starts (its fields then go on every event logged during it)
    // and again when the response finishes: only then are the route, the caller and the
    // API's error code known. At the start, `route` would be the logger's own middleware.
    // A request the client gave up on (a phone losing its network mid-upload) is logged
    // when the connection closes, before any answer: it says "aborted", not a status.
    customProps: (req: Req, res: Res) =>
      req.auth === undefined && !res.headersSent
        ? {}
        : {
            ...(res.headersSent ? { route: req.route?.path } : {}),
            userId: req.auth?.userId,
            deviceId: req.auth?.deviceId,
            errorCode: res.locals?.errorCode,
            ...(res.writableEnded ? {} : { aborted: true }),
          },
    customSuccessMessage: (req: Req, res: Res) => requestMessage(req, res),
    customErrorMessage: (req: Req, res: Res) => requestMessage(req, res),
    serializers: {
      // Express's resolved client address (TRUST_PROXY decides which hop that is).
      req: (req: { id: unknown; method: string; url?: string; ip?: string; raw?: Req }) => ({
        id: req.id,
        method: req.method,
        url: pathOf(req.raw?.originalUrl ?? req.url),
        ip: req.raw?.ip ?? req.ip,
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      err: safeError,
    },
    // The serializers already keep headers and bodies out; this only catches an object
    // logged by mistake.
    redact: {
      paths: [
        "password",
        "newPassword",
        "currentPassword",
        "token",
        "passwordHash",
        "*.password",
        "*.newPassword",
        "*.currentPassword",
        "*.token",
        "*.passwordHash",
      ],
      censor: "[redacted]",
    },
    autoLogging: {
      // The container's health check calls it every 30 seconds.
      ignore: (req: IncomingMessage) => pathOf(req.url) === "/healthz",
    },
  };
  return {
    pinoHttp: stream === undefined ? options : [options, stream],
    assignResponse: true,
  };
}
