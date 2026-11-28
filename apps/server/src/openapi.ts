import { type INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from "@nestjs/swagger";
import { SERVER_VERSION } from "./version.js";

/**
 * The API contract, as OpenAPI 3.1: its schemas are JSON Schema, which typify and ajv read
 * as they are, and openapi-typescript generates the same types as from 3.0.
 */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = baseConfig();
  return tidy(buildStrictOpenApiDocument(app, config)) as OpenAPIObject;
}

/**
 * The document before `tidy`: response objects still say `additionalProperties: false`.
 * Tests validate real responses against this one, so a response that leaks an undeclared
 * field (a password hash, an internal column) fails.
 */
export function buildStrictOpenApiDocument(
  app: INestApplication,
  config = baseConfig(),
): OpenAPIObject {
  return SwaggerModule.createDocument(app, config);
}

function baseConfig() {
  return new DocumentBuilder()
    .setTitle("Simple Voice Diary API")
    .setDescription(
      "Every request should carry `X-Client-Version: x.y.z`. Authenticated requests must: a missing one is answered 400 `client.version_required`, one older than the server accepts 426 `client.outdated`. Errors are `{ code, message, details? }`; act on `code`.",
    )
    .setVersion(SERVER_VERSION)
    .setOpenAPIVersion("3.1.0")
    .addBearerAuth(
      { type: "http", scheme: "bearer", bearerFormat: "opaque", description: "Device token" },
      "deviceToken",
    )
    .build();
}

const SAFE = 9007199254740991;

/**
 * Makes the generated document a good contract:
 * - drops `additionalProperties: false`. The server rejects unknown request fields at run
 *   time, but a contract that forbids them makes generated clients reject any field a newer
 *   server adds to a response.
 * - drops the "safe integer" bounds zod adds to every integer.
 * - sorts keys, so the committed file only changes when the API does.
 */
function tidy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(tidy);
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([key, v]) => {
      if (key === "additionalProperties" && v === false) return false;
      if (key === "minimum" && v === -SAFE) return false;
      if (key === "maximum" && v === SAFE) return false;
      return true;
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(entries.map(([k, v]) => [k, tidy(v)]));
}
