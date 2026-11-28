import { statSync } from "node:fs";
import { Controller, Get, Inject } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { AdminOnly } from "../auth/auth.context.js";
import { Authed } from "../auth/auth.decorators.js";
import { Disk, StorageState } from "../common/disk.js";
import { CONFIG, type Config } from "../config/config.js";
import { databaseFile } from "../db/database.js";
import { JobsRepo } from "../jobs/jobs.repo.js";
import { UsersRepo } from "../users/users.repo.js";
import { API_VERSION, SERVER_VERSION } from "../version.js";

const AdminStatus = z
  .object({
    version: z.string(),
    apiVersion: z.string(),
    userCount: z.int(),
    disk: z.object({
      freeBytes: z
        .int()
        .meta({ description: "Free space on the volume that holds the data directory." }),
      totalBytes: z.int(),
      databaseBytes: z.int(),
      storage: StorageState,
    }),
    jobs: z.object({
      queued: z.int(),
      running: z.int(),
      failed: z.int(),
      oldestQueuedAt: z
        .string()
        .nullable()
        .meta({ description: "A growing age here means the job runner is stuck." }),
    }),
  })
  .meta({ id: "AdminStatusDto" });

@ApiTags("admin")
@Controller("admin")
@Authed()
@AdminOnly()
export class AdminController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly users: UsersRepo,
    private readonly jobs: JobsRepo,
    private readonly disk: Disk,
  ) {}

  @Get("status")
  @ApiOperation({
    operationId: "getAdminStatus",
    summary: "Server health for the operator: version, disk and the job queue.",
  })
  @ApiOkResponse({ standardSchema: AdminStatus })
  status(): z.infer<typeof AdminStatus> {
    const space = this.disk.space();
    let databaseBytes = 0;
    try {
      databaseBytes = statSync(databaseFile(this.config.dataDir)).size;
    } catch {
      // in-memory database (OpenAPI generation)
    }
    return {
      version: SERVER_VERSION,
      apiVersion: API_VERSION,
      userCount: this.users.count(),
      disk: { ...space, databaseBytes, storage: this.disk.state() },
      jobs: this.jobs.stats(),
    };
  }
}
