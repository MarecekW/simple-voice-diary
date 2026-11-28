import { applyDecorators, HttpException } from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import { z } from "zod";

/** The body of every error response. Clients switch on `code`, never on `message`. */
const ErrorSchema = z
  .object({
    code: z.string().meta({ description: "Stable machine code.", example: "entry.deleted" }),
    message: z.string().meta({ description: "English text for logs. Not shown to users." }),
    details: z
      .record(z.string(), z.unknown())
      .optional()
      .meta({ description: "Extra data for this code, e.g. `{ epoch }` with `sync.resync`." }),
  })
  .meta({ id: "ErrorDto" });
export type ErrorBody = z.infer<typeof ErrorSchema>;

/** Throw this from application code to answer with a specific error code. */
export class ApiError extends HttpException {
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super({ code, message, ...(details === undefined ? {} : { details }) }, status);
  }
}

/** Documents the error statuses an operation can answer with. All share one shape. */
export function ApiErrors(...statuses: number[]): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ...statuses.map((status) => ApiResponse({ status, standardSchema: ErrorSchema })),
  );
}

/** Codes for errors raised by the framework (routing, body parsing) rather than by our code. */
export const DEFAULT_CODES: Record<number, string> = {
  400: "request.invalid",
  401: "auth.required",
  403: "auth.forbidden",
  404: "not_found",
  409: "conflict",
  413: "request.too_large",
  415: "request.unsupported_media_type",
  422: "request.unprocessable",
  426: "client.outdated",
  429: "rate_limited",
};
