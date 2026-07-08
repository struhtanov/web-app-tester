import OpenAI from "openai";
import { explorerTools } from "./toolDefinitions.ts";
import { BrowserController } from "./browserController.ts";
import { buildRunBilling, UsageAccumulator } from "./runBilling.ts";
import { RunStore } from "../runs/runStore.ts";
import type { ExplorerRun, RunExecutor } from "../types.ts";

interface OpenAIPlaywrightRunExecutorOptions {
  runStore: RunStore;
  model: string;
  publicBaseUrl: string;
}

type FunctionCallItem = {
  type: "function_call";
  name: string;
  arguments: string;
  call_id: string;
};

export class OpenAIPlaywrightRunExecutor implements RunExecutor {
  private client?: OpenAI;
  private readonly options: OpenAIPlaywrightRunExecutorOptions;

  constructor(options: OpenAIPlaywrightRunExecutorOptions) {
    this.options = options;
  }

  async execute(run: ExplorerRun): Promise<void> {
    this.requireApiKey();
    const usageAccumulator = new UsageAccumulator(this.options.model);
    const controller = new BrowserController({
      run,
      runStore: this.options.runStore,
      publicBaseUrl: this.options.publicBaseUrl
    });

    this.options.runStore.setStatus(run.runId, "running");
    this.options.runStore.appendEvent(run.runId, "run_started", {
      runId: run.runId,
      url: run.input.url
    });

    try {
      await controller.start();
      await controller.captureScreenshot("Initial page after load.");

      let input: unknown[] = [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: buildUserPrompt(run)
            }
          ]
        }
      ];

      let finished = false;
      let iterations = 0;
      const maxIterations = run.input.maxSteps + run.input.maxScreens + 10;

      while (!finished && iterations < maxIterations) {
        iterations += 1;
        if (controller.hasReachedStepLimit()) {
          run.report.summary =
            run.report.summary || `Stopped after reaching the maxSteps limit of ${run.input.maxSteps}.`;
          break;
        }

        const response = await this.getClient().responses.create({
          model: this.options.model,
          instructions: buildSystemPrompt(run),
          input: input as never,
          tools: explorerTools as never,
          parallel_tool_calls: false
        });
        usageAccumulator.addResponse(response);

        const output = Array.isArray(response.output) ? (response.output as unknown[]) : [];
        input = input.concat(output);

        const functionCalls = output.filter(isFunctionCallItem);
        if (functionCalls.length === 0) {
          run.report.summary = extractOutputText(response) || run.report.summary || "Exploration finished.";
          break;
        }

        for (const call of functionCalls) {
          const args = parseToolArguments(call.arguments);
          const toolResult = await this.handleToolCall(controller, call.name, args);
          input.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: JSON.stringify(toolResult)
          });

          if (toolResult.screenshotPath) {
            input.push(await controller.screenshotInputMessage(toolResult.screenshotPath, String(args.note ?? "")));
          }

          if (call.name === "finish") {
            finished = true;
            run.report.summary = String(args.summary ?? "Exploration finished.");
            break;
          }
        }
      }

      if (!run.report.summary) {
        run.report.summary = "Exploration finished without a model-provided summary.";
      }

      run.report.billing = await buildRunBilling(this.options.model, usageAccumulator.summary());
      this.options.runStore.setStatus(run.runId, "completed");
      await this.options.runStore.persistReport(run.runId);
      this.options.runStore.appendEvent(run.runId, "run_finished", {
        runId: run.runId,
        summary: run.report.summary,
        billing: run.report.billing,
        reportUrl: `/runs/${run.runId}/report`
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      run.report.summary = `Exploration failed: ${message}`;
      run.report.billing = await buildRunBilling(this.options.model, usageAccumulator.summary());
      this.options.runStore.setStatus(run.runId, "failed", message);
      await this.options.runStore.persistReport(run.runId).catch(() => undefined);
      this.options.runStore.appendEvent(run.runId, "run_failed", {
        runId: run.runId,
        message,
        billing: run.report.billing
      });
    } finally {
      await controller.close();
    }
  }

  private async handleToolCall(controller: BrowserController, name: string, args: Record<string, unknown>) {
    switch (name) {
      case "observe_page":
        return {
          ok: true,
          data: await controller.observePage()
        };
      case "screenshot":
        return controller.captureScreenshot(String(args.note ?? "Captured by model."));
      case "click":
        return controller.click(String(args.elementId), String(args.reason ?? ""));
      case "type":
        return controller.type(String(args.elementId), String(args.text ?? ""), String(args.reason ?? ""));
      case "press":
        return controller.press(String(args.key), String(args.reason ?? ""));
      case "scroll": {
        const direction = args.direction === "up" ? "up" : "down";
        const amount = args.amount === "small" || args.amount === "large" ? args.amount : "medium";
        return controller.scroll(direction, amount, String(args.reason ?? ""));
      }
      case "get_errors":
        return controller.getAllErrors();
      case "finish":
        return {
          ok: true,
          message: "Run marked finished."
        };
      default:
        return {
          ok: false,
          message: `Unknown tool: ${name}`
        };
    }
  }

  private requireApiKey(): void {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY is required to execute exploration runs");
    }
  }

  private getClient(): OpenAI {
    this.client ??= new OpenAI();
    return this.client;
  }
}

function buildSystemPrompt(run: ExplorerRun): string {
  return [
    "You are an autonomous QA explorer for public single-page web apps.",
    "Your goal is to discover meaningful screens, capture screenshots, and report browser/runtime problems.",
    "Use observe_page first whenever page state may have changed.",
    "Capture screenshots for distinct screens or important states.",
    "Stay inside same-origin safe mode. Do not try to bypass blocked actions.",
    "Exercise harmless same-origin form flows with synthetic data, including add/create/search/filter forms.",
    "When a visible add/create form exists, prioritize filling required fields and submitting it early with harmless test values.",
    "Click submit buttons when the form appears local and non-destructive, such as adding a demo item.",
    "Avoid destructive-looking actions such as delete, remove, checkout, pay, confirm payment, save changes, or logout.",
    "Prefer navigation controls, tabs, menus, dialogs, filters, read-only exploration, and safe create flows.",
    `Stop after at most ${run.input.maxSteps} actions and ${run.input.maxScreens} screenshots.`,
    "Call finish with a concise user-readable report summary when you have explored enough or hit limits.",
    "Format the final summary as a numbered scenario list.",
    "Each line should be: '1. Scenario name - worked.' or '2. Scenario name - failed. Reason: specific error or broken behavior.'",
    "Mention browser/runtime errors, failed requests, and page exceptions in the relevant scenario reason."
  ].join("\n");
}

function buildUserPrompt(run: ExplorerRun): string {
  return [
    `Explore this app: ${run.input.url}`,
    run.input.description ? `App description: ${run.input.description}` : "No app description was provided.",
    "Return useful coverage rather than exhaustive crawling."
  ].join("\n");
}

function parseToolArguments(rawArguments: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(rawArguments || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function isFunctionCallItem(item: unknown): item is FunctionCallItem {
  return (
    typeof item === "object" &&
    item !== null &&
    (item as { type?: unknown }).type === "function_call" &&
    typeof (item as { name?: unknown }).name === "string" &&
    typeof (item as { call_id?: unknown }).call_id === "string"
  );
}

function extractOutputText(response: unknown): string | undefined {
  const maybeText = (response as { output_text?: unknown }).output_text;
  return typeof maybeText === "string" && maybeText.trim() ? maybeText : undefined;
}
