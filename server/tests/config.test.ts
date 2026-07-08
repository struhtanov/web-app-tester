import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";

const envKeys = [
  "OPENAI_API_KEY",
  "OPENAI_MODEL",
  "PORT",
  "RUN_DATA_DIR",
  "DATABASE_PATH",
  "STATIC_DIR",
  "PUBLIC_BASE_URL"
];
const originalEnv = new Map<string, string | undefined>();

for (const key of envKeys) {
  originalEnv.set(key, process.env[key]);
}

afterEach(() => {
  for (const key of envKeys) {
    const value = originalEnv.get(key);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("loadConfig", () => {
  it("loads project .env files without overriding existing environment variables", async () => {
    for (const key of envKeys) {
      delete process.env[key];
    }
    process.env.OPENAI_MODEL = "model-from-shell";

    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "web-explorer-config-"));
    await fs.mkdir(path.join(projectRoot, "client"), { recursive: true });
    await fs.mkdir(path.join(projectRoot, "server", "src"), { recursive: true });
    await fs.writeFile(path.join(projectRoot, "package.json"), "{}");
    await fs.writeFile(path.join(projectRoot, "client", "package.json"), "{}");
    await fs.writeFile(path.join(projectRoot, "server", "package.json"), "{}");
    await fs.writeFile(
      path.join(projectRoot, ".env"),
      [
        "OPENAI_API_KEY=from-dotenv",
        "OPENAI_MODEL=from-dotenv",
        "RUN_DATA_DIR=custom-runs",
        "DATABASE_PATH=custom.sqlite",
        "STATIC_DIR=custom-public"
      ].join("\n")
    );
    await fs.writeFile(path.join(projectRoot, ".env.local"), "OPENAI_API_KEY=from-local\nPORT=4567\n");

    const entryModuleUrl = pathToFileURL(path.join(projectRoot, "server", "src", "index.ts")).href;
    const config = loadConfig(entryModuleUrl);

    expect(process.env.OPENAI_API_KEY).toBe("from-local");
    expect(config.openAIModel).toBe("model-from-shell");
    expect(config.port).toBe(4567);
    expect(config.runsDir).toBe(path.join(projectRoot, "custom-runs"));
    expect(config.databasePath).toBe(path.join(projectRoot, "custom.sqlite"));
    expect(config.staticDir).toBe(path.join(projectRoot, "custom-public"));
  });
});
