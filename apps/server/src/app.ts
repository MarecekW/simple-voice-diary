import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { type NestExpressApplication } from "@nestjs/platform-express";
import { AppModule, type AppDeps } from "./app.module.js";
import { ApiExceptionFilter } from "./common/api-exception.filter.js";
import { createValidationPipe } from "./common/validation.js";
import { Logger } from "nestjs-pino";
import { type Config } from "./config/config.js";

type Req = { method: string; path: string };
type Res = {
  setHeader(name: string, value: string): void;
  status(code: number): Res;
  type(type: string): Res;
  send(body: string): void;
  json(body: unknown): void;
};

/**
 * Headers on every answer. The server answers only the apps, never a browser
 * page: no CORS (a web page on another site may not call it), nothing may be framed, run,
 * embedded by another site or kept by a cache. Handlers that know better, like immutable
 * audio, set their own Cache-Control afterwards. HSTS belongs to the proxy that holds the
 * certificate.
 */
function securityHeaders(_req: Req, res: Res, next: () => void): void {
  // One user's private data, and a client that asks again must get the present state (a
  // phone's HTTP stack would otherwise answer a repeated GET from its own cache).
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  next();
}

/**
 * `/` says in plain text that the server is up, for someone who opens the address in a
 * browser. Any other path outside `/api` and `/healthz` gets the API's 404 instead of
 * Express's HTML page.
 */
function outsideTheApi(req: Req, res: Res, next: () => void): void {
  if (req.path === "/healthz" || req.path.startsWith("/api/")) {
    next();
    return;
  }
  if (req.path === "/" && (req.method === "GET" || req.method === "HEAD")) {
    res.status(200).type("text/plain").send("Simple Voice Diary server: OK\n");
    return;
  }
  res.status(404).json({ code: "not_found", message: "Not found" });
}

/**
 * Builds the application without listening. Shared by the server, the tests and OpenAPI
 * generation. `deps` lets tests supply their own clock.
 */
export async function createApp(
  config: Config,
  deps: AppDeps = {},
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config, deps), {
    // Held until the JSON logger below takes over; a boot that fails still prints them.
    bufferLogs: true,
    bodyParser: false,
  });
  app.useLogger(app.get(Logger));
  // The JSON body parser is installed by AppModule, after the request logger.
  // Everything lives under /api/v1 except the unauthenticated health check.
  app.setGlobalPrefix("api/v1", { exclude: ["healthz"] });
  app.set("trust proxy", config.trustProxy);
  // Nothing names the stack: no X-Powered-By (Node sends no Server header either), and no
  // ETag, which no-store makes useless anyway.
  app.disable("x-powered-by");
  app.set("etag", false);
  app.use(securityHeaders);
  app.use(outsideTheApi);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalPipes(createValidationPipe());
  // An audio upload over a slow link can take far longer than Node's default 5 minutes
  // (200 MB at 1 Mbit/s is about half an hour).
  (app.getHttpServer() as { requestTimeout: number }).requestTimeout = 60 * 60 * 1000;
  app.enableShutdownHooks();
  return app;
}
