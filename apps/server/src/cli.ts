// `diary`: the operator's commands inside the container.
import { loadConfig } from "./config/config.js";
import { runCommand } from "./cli/commands.js";

process.exitCode = await runCommand(process.argv.slice(2), loadConfig().dataDir, (line) =>
  console.log(line),
);
