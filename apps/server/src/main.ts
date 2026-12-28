import { Logger } from "@nestjs/common";
import { createApp } from "./app.js";
import { loadConfig } from "./config/config.js";
import { SERVER_VERSION } from "./version.js";

const config = loadConfig();
const app = await createApp(config);
await app.listen(config.port, config.host);
new Logger("Server").log(
  {
    event: "server.started",
    version: SERVER_VERSION,
    port: config.port,
    trustProxy: config.trustProxy,
    logLevel: config.logLevel,
  },
  "Server started",
);
