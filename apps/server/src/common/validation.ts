import { StandardSchemaValidationPipe } from "@nestjs/common";
import { z } from "zod";
import { ApiError } from "./api-error.js";

/**
 * An id in a path or a body. Ids are compared as lower-case text, and a UUID may arrive in
 * upper case: `…AB` and `…ab` are one id.
 */
// `overwrite` (not `transform`) keeps the schema describable in the API contract.
export const Uuid = z.uuid().overwrite((v) => v.toLowerCase());

/**
 * Validates every `@Body({ schema })`, `@Query({ schema })` and `@Param(name, { schema })`
 * against its zod schema. Request schemas are strict objects, so an unknown or
 * server-owned field is rejected here, before any application code runs.
 */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    transform: true,
    exceptionFactory: (issues) =>
      new ApiError(400, "request.invalid", "The request is not valid.", {
        issues: issues.map((issue) => ({
          path: (issue.path ?? []).map((p) => (typeof p === "object" ? p.key : p)).join("."),
          message: issue.message,
        })),
      }),
  });
}
