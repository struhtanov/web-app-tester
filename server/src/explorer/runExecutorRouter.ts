import type { ExplorerRun, RunExecutor } from "../types.ts";

interface RunExecutorRouterOptions {
  computerExecutor: RunExecutor;
  legacyExecutor: RunExecutor;
}

export class RunExecutorRouter implements RunExecutor {
  private readonly computerExecutor: RunExecutor;
  private readonly legacyExecutor: RunExecutor;

  constructor(options: RunExecutorRouterOptions) {
    this.computerExecutor = options.computerExecutor;
    this.legacyExecutor = options.legacyExecutor;
  }

  execute(run: ExplorerRun): Promise<void> {
    return (run.input.agentMode ?? "computer") === "legacy"
      ? this.legacyExecutor.execute(run)
      : this.computerExecutor.execute(run);
  }
}
