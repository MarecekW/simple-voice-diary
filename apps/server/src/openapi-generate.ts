// Writes spec/api/openapi.json from the server code. Uses an in-memory database and never listens.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { loadConfig } from "./config/config.js";
import { buildOpenApiDocument } from "./openapi.js";

const out = fileURLToPath(new URL("../../../spec/api/openapi.json", import.meta.url));
const app = await createApp(
  { ...loadConfig({}), dataDir: ":memory:", logLevel: "silent" },
  { autoRunJobs: false },
);
await app.init();
writeFileSync(out, `${JSON.stringify(buildOpenApiDocument(app), null, 2)}\n`);
await app.close();
console.log(`wrote ${out}`);
