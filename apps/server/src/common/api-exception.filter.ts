import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import { DEFAULT_CODES, type ErrorBody } from "./api-error.js";

type Reply = {
  status(code: number): { json(body: ErrorBody): void };
  locals: Record<string, unknown>;
};

/** Turns every error into `{ code, message, details? }`. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("ApiError");

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp().getResponse<Reply>();
    // The request's log line names the API's error code (logger.config.ts).
    const reply = {
      status: (code: number) => ({
        json: (body: ErrorBody) => {
          http.locals.errorCode = body.code;
          http.status(code).json(body);
        },
      }),
    };

    if (!(exception instanceof HttpException)) {
      // A bug or an unavailable dependency. Log it (as `err`, whose serializer keeps a
      // failed query's parameters out); tell the client nothing about internals.
      this.logger.error({ event: "request.failed", err: exception }, "Unhandled error");
      reply.status(500).json({ code: "internal", message: "Internal server error" });
      return;
    }

    const status = exception.getStatus();
    const body: unknown = exception.getResponse();
    if (
      typeof body === "object" &&
      body !== null &&
      "code" in body &&
      typeof body.code === "string"
    ) {
      reply.status(status).json(body as ErrorBody);
      return;
    }
    reply.status(status).json({
      code: DEFAULT_CODES[status] ?? (status >= 500 ? "internal" : "request.invalid"),
      message: exception.message,
    });
  }
}
