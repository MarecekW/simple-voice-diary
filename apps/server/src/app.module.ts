import { Disk } from "./common/disk.js";
import {
  Global,
  Module,
  RequestMethod,
  type DynamicModule,
  type MiddlewareConsumer,
  type NestModule,
} from "@nestjs/common";
import { json } from "express";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { LoggerModule } from "nestjs-pino";
import { type DestinationStream } from "pino";
import { BackgroundController } from "./account/background.controller.js";
import { AdminController } from "./admin/admin.controller.js";
import { AudioController } from "./audio/audio.controller.js";
import { MediaJob } from "./audio/media.job.js";
import { AudioStorage } from "./audio/storage.js";
import { AuthController, MeController, SetupController } from "./auth/auth.controller.js";
import { AuthGuard } from "./auth/auth.guard.js";
import { AuthService } from "./auth/auth.service.js";
import { clientNetwork } from "./common/client-network.js";
import { Clock } from "./common/clock.js";
import { Ids } from "./common/ids.js";
import { CONFIG, type Config } from "./config/config.js";
import { buildLoggerConfig } from "./config/logger.config.js";
import { DatabaseModule } from "./db/database.module.js";
import { DevicesController } from "./devices/devices.controller.js";
import { DevicesRepo } from "./devices/devices.repo.js";
import { EntriesController } from "./entries/entries.controller.js";
import { EntriesRepo } from "./entries/entries.repo.js";
import { EntriesService } from "./entries/entries.service.js";
import { TagsController } from "./entries/tags.controller.js";
import { ExportController } from "./export/export.controller.js";
import { HealthController } from "./health/health.controller.js";
import { Housekeeping } from "./housekeeping/housekeeping.js";
import { JOB_RUNNER_OPTIONS, JobRunner } from "./jobs/job-runner.js";
import { JobsRepo } from "./jobs/jobs.repo.js";
import { ChangeLog } from "./sync/change-log.js";
import { SyncController } from "./sync/sync.controller.js";
import { UsersController } from "./users/users.controller.js";
import { UsersRepo } from "./users/users.repo.js";

const usernameOf = (req: Record<string, unknown>): string => {
  const username = (req.body as { username?: unknown } | undefined)?.username;
  return typeof username === "string" ? username.trim().toLowerCase() : "";
};

/** Replaceable dependencies. Tests pass a clock they control, run jobs by hand and read the log. */
export type AppDeps = {
  clock?: Clock;
  disk?: Disk;
  autoRunJobs?: boolean;
  logStream?: DestinationStream;
};

/** Things every module may inject: configuration, the clock and the id source. */
@Global()
@Module({})
class CoreModule {
  static forRoot(config: Config, deps: AppDeps): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: Clock, useValue: deps.clock ?? new Clock() },
        deps.disk === undefined ? Disk : { provide: Disk, useValue: deps.disk },
        Ids,
      ],
      exports: [CONFIG, Clock, Disk, Ids],
    };
  }
}

/**
 * JSON only: no form posts (a web page could send one to the API without asking). The
 * largest JSON body is an entry with a 20,000-character note: in 4-byte characters, or
 * escaped by a client as \uXXXX pairs, up to about 240 kB. Audio is never parsed: it is
 * read as a stream by its own route.
 */
const JSON_BODY_LIMIT = "512kb";

@Module({})
export class AppModule implements NestModule {
  /**
   * Installed here rather than with `app.useBodyParser`: this runs after the request
   * logger's middleware (an imported module's), so a body that is not JSON is still logged
   * with its request id.
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(json({ limit: JSON_BODY_LIMIT }))
      .forRoutes({ path: "{*splat}", method: RequestMethod.ALL });
  }

  static forRoot(config: Config, deps: AppDeps = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.forRoot(config, deps),
        LoggerModule.forRoot(buildLoggerConfig(config, deps.logStream)),
        DatabaseModule,
        // Credential endpoints only. Two limits a minute: 10 per address and username (one
        // account cannot be hammered from one place) and 60 per address (one place cannot
        // try many accounts). The address is the real client when TRUST_PROXY is set.
        ThrottlerModule.forRoot({
          throttlers: [
            {
              name: "account",
              ttl: 60_000,
              limit: 10,
              getTracker: (req) =>
                `${clientNetwork(req.ip as string | undefined)}|${usernameOf(req)}`,
            },
            {
              name: "address",
              ttl: 60_000,
              limit: 60,
              getTracker: (req) => clientNetwork(req.ip as string | undefined),
            },
          ],
        }),
      ],
      controllers: [
        HealthController,
        SetupController,
        AuthController,
        MeController,
        UsersController,
        DevicesController,
        EntriesController,
        TagsController,
        AudioController,
        BackgroundController,
        ExportController,
        AdminController,
        SyncController,
      ],
      providers: [
        UsersRepo,
        DevicesRepo,
        ChangeLog,
        EntriesRepo,
        EntriesService,
        { provide: JOB_RUNNER_OPTIONS, useValue: { autoStart: deps.autoRunJobs ?? true } },
        JobsRepo,
        JobRunner,
        AudioStorage,
        MediaJob,
        Housekeeping,
        AuthService,
        ThrottlerGuard,
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
    };
  }
}
