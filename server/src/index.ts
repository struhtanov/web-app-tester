import fs from "node:fs/promises";
import path from "node:path";
import { createApp } from "./http/app.ts";
import { loadConfig } from "./config.ts";
import { RunStore } from "./runs/runStore.ts";
import { OpenAIPlaywrightRunExecutor } from "./explorer/openAIPlaywrightRunExecutor.ts";
import { ComputerUseRunExecutor } from "./explorer/computerUseRunExecutor.ts";
import { RunExecutorRouter } from "./explorer/runExecutorRouter.ts";

const config = loadConfig(import.meta.url);
await fs.mkdir(config.runsDir, { recursive: true });
await fs.mkdir(path.dirname(config.databasePath), { recursive: true });

const runStore = new RunStore(config.runsDir, config.databasePath);
const legacyExecutor = new OpenAIPlaywrightRunExecutor({
  runStore,
  model: config.openAIModel,
  publicBaseUrl: config.publicBaseUrl
});
const computerExecutor = new ComputerUseRunExecutor({
  runStore,
  model: config.openAIModel,
  publicBaseUrl: config.publicBaseUrl
});
const runExecutor = new RunExecutorRouter({ computerExecutor, legacyExecutor });

const app = createApp({ runStore, runExecutor, staticDir: config.staticDir });

const server = app.listen(config.port, () => {
  console.log(`Web App Explorer listening on http://localhost:${config.port}`);
});

function shutdown(): void {
  server.close(() => {
    runStore.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
