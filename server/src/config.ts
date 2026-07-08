import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export interface AppConfig {
  port: number;
  runsDir: string;
  databasePath: string;
  staticDir: string;
  publicBaseUrl: string;
  openAIModel: string;
}

export function loadConfig(entryModuleUrl = import.meta.url): AppConfig {
  const entryDir = path.dirname(fileURLToPath(entryModuleUrl));
  const projectRoot = resolveProjectRoot(entryDir);
  loadDotEnvFiles(projectRoot);

  return {
    port: Number.parseInt(process.env.PORT ?? "3000", 10),
    runsDir: process.env.RUN_DATA_DIR
      ? resolveFromProjectRoot(projectRoot, process.env.RUN_DATA_DIR)
      : path.join(projectRoot, "data", "runs"),
    databasePath: process.env.DATABASE_PATH
      ? resolveFromProjectRoot(projectRoot, process.env.DATABASE_PATH)
      : path.join(projectRoot, "data", "runs.sqlite"),
    staticDir: process.env.STATIC_DIR
      ? resolveFromProjectRoot(projectRoot, process.env.STATIC_DIR)
      : path.join(projectRoot, "client", "dist"),
    publicBaseUrl: process.env.PUBLIC_BASE_URL ?? "",
    openAIModel: process.env.OPENAI_MODEL ?? "gpt-5.5"
  };
}

function resolveProjectRoot(entryDir: string): string {
  const candidates = [
    entryDir,
    path.resolve(entryDir, ".."),
    path.resolve(entryDir, "../.."),
    process.cwd(),
    path.resolve(process.cwd(), "..")
  ];

  for (const candidate of candidates) {
    const hasWorkspacePackages =
      fs.existsSync(path.join(candidate, "client", "package.json")) &&
      fs.existsSync(path.join(candidate, "server", "package.json"));

    if (fs.existsSync(path.join(candidate, "package.json")) && hasWorkspacePackages) {
      return candidate;
    }
  }

  return process.cwd();
}

function loadDotEnvFiles(projectRoot: string): void {
  dotenv.config({ path: path.join(projectRoot, ".env.local"), quiet: true });
  dotenv.config({ path: path.join(projectRoot, ".env"), quiet: true });
}

function resolveFromProjectRoot(projectRoot: string, value: string): string {
  return path.isAbsolute(value) ? value : path.join(projectRoot, value);
}
