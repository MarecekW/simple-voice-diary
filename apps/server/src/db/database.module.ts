import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import { Clock } from "../common/clock.js";
import { CONFIG, type Config } from "../config/config.js";
import { DB, openDatabase } from "./database.js";

const DB_HANDLE = Symbol("DB_HANDLE");
type Handle = ReturnType<typeof openDatabase>;

@Global()
@Module({
  providers: [
    {
      provide: DB_HANDLE,
      inject: [CONFIG, Clock],
      useFactory: (config: Config, clock: Clock) => openDatabase(config.dataDir, () => clock.now()),
    },
    { provide: DB, inject: [DB_HANDLE], useFactory: (handle: Handle) => handle.db },
  ],
  exports: [DB],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DB_HANDLE) private readonly handle: Handle) {}

  onApplicationShutdown(): void {
    this.handle.close();
  }
}
