import { Controller, Get, Inject } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { Public } from "../auth/auth.context.js";
import { Clock } from "../common/clock.js";
import { DB, minClientVersion, readMeta, type Db } from "../db/database.js";
import { API_VERSION, SERVER_VERSION } from "../version.js";

const HealthSchema = z
  .object({
    // A plain string, not an enum: a new value must never break an old client on the one
    // endpoint the upgrade path depends on.
    status: z.string().meta({ example: "ok" }),
    version: z.string().meta({ description: "Server release version.", example: "0.1.0" }),
    apiVersion: z.string().meta({ description: "API version this server speaks.", example: "v1" }),
    minClientVersion: z.string().meta({ description: "Oldest client version the server accepts." }),
    serverTime: z
      .string()
      .meta({ description: "Server clock, for a client's clock-skew warning." }),
    instanceId: z.string().meta({
      description: "Identifies this server. Clients key their local data by it and the user.",
    }),
  })
  .meta({ id: "HealthDto" });

@ApiTags("health")
@Controller()
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  @Get("healthz")
  @Public()
  @ApiOperation({
    operationId: "getHealth",
    summary: "Liveness and version information. No authentication.",
  })
  @ApiOkResponse({ standardSchema: HealthSchema })
  health(): z.infer<typeof HealthSchema> {
    return {
      status: "ok",
      version: SERVER_VERSION,
      apiVersion: API_VERSION,
      minClientVersion: minClientVersion(this.db),
      serverTime: this.clock.iso(),
      instanceId: readMeta(this.db, "instance_id") ?? "",
    };
  }
}
