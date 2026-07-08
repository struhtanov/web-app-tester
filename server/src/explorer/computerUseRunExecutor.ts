import OpenAI from "openai";
import { BrowserController, type StepScreenshot } from "./browserController.ts";
import {
  describeComputerAction,
  isComputerCallItem,
  normalizeComputerActions,
  type ComputerAction
} from "./computerActions.ts";
import { buildRunBilling, UsageAccumulator } from "./runBilling.ts";
import { RunStore } from "../runs/runStore.ts";
import type { ActionTraceEntry, ExplorerRun, RunExecutor } from "../types.ts";

interface ComputerUseRunExecutorOptions {
  runStore: RunStore;
  model: string;
  publicBaseUrl: string;
  client?: ComputerUseClient;
  controllerFactory?: (run: ExplorerRun) => ComputerUseController;
}

interface ComputerCallItem {
  type: "computer_call";
  call_id: string;
  action?: ComputerAction;
  actions?: ComputerAction[];
  pending_safety_checks?: Array<{ id: string; code?: string; message?: string }>;
}

interface FunctionCallItem {
  type: "function_call";
  name: string;
  arguments: string;
  call_id: string;
}

const maxConsecutiveActionFailures = 3;

interface FunctionCallHandling {
  output: Record<string, unknown>;
  note?: string;
}

interface ComputerUseClient {
  responses: {
    create(input: unknown): Promise<ComputerUseResponse>;
  };
}

interface ComputerUseResponse {
  id: string;
  output?: unknown[];
  output_text?: string;
}

interface ComputerUseController {
  start(): Promise<void>;
  close(): Promise<void>;
  captureStepScreenshot(step: number): Promise<StepScreenshot>;
  recordVisitedScreenFromStep(screenshot: StepScreenshot, note: string): void;
  hasReachedStepLimit(): boolean;
  actionCount(): number;
  executeComputerAction(action: ComputerAction): Promise<ActionTraceEntry>;
  attachStepScreenshotToActions(startIndex: number, screenshotUrl: string): void;
  readScreenshotBase64(screenshotPath: string): Promise<string>;
}

export class ComputerUseRunExecutor implements RunExecutor {
  private client?: ComputerUseClient;
  private readonly options: ComputerUseRunExecutorOptions;

  constructor(options: ComputerUseRunExecutorOptions) {
    this.options = options;
  }

  async execute(run: ExplorerRun): Promise<void> {
    this.requireApiKeyUnlessClientInjected();
    const usageAccumulator = new UsageAccumulator(this.options.model);
    const controller = this.createController(run);

    this.options.runStore.setStatus(run.runId, "running");
    this.options.runStore.appendEvent(run.runId, "run_started", {
      runId: run.runId,
      url: run.input.url,
      agentMode: "computer"
    });

    try {
      await controller.start();
      const initialScreenshot = await controller.captureStepScreenshot(0);
      controller.recordVisitedScreenFromStep(initialScreenshot, "Initial page after load.");

      let response = await this.getClient().responses.create({
        model: this.options.model,
        instructions: buildSystemPrompt(run),
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: buildUserPrompt(run)
              }
            ]
          }
        ] as never,
        tools: computerUseTools() as never,
        parallel_tool_calls: false
      });
      usageAccumulator.addResponse(response);

      let finished = false;
      let iterations = 0;
      let consecutiveFailures = 0;
      const maxIterations = run.input.maxSteps + 10;
      let pendingStepNote: string | undefined;

      while (!finished && iterations < maxIterations) {
        iterations += 1;

        if (controller.hasReachedStepLimit()) {
          run.report.summary =
            run.report.summary || `Stopped after reaching the maxSteps limit of ${run.input.maxSteps}.`;
          break;
        }

        const output = Array.isArray(response.output) ? (response.output as unknown[]) : [];
        const functionCalls = output.filter(isFunctionCallItem);
        const handledFunctionCalls = functionCalls.map((call) => this.handleFunctionCall(run, call));
        const functionOutputs = handledFunctionCalls.map((call) => call.output);
        const latestFunctionNote = lastDefined(handledFunctionCalls.map((call) => call.note));
        if (latestFunctionNote) {
          pendingStepNote = latestFunctionNote;
        }
        const computerCalls = output.filter(isComputerCallItem) as ComputerCallItem[];

        if (computerCalls.length === 0 && functionOutputs.length === 0) {
          run.report.summary = extractOutputText(response) || run.report.summary || "Computer exploration finished.";
          break;
        }

        if (computerCalls.length === 0) {
          response = await this.getClient().responses.create({
            model: this.options.model,
            tools: computerUseTools() as never,
            previous_response_id: response.id,
            input: functionOutputs as never
          });
          usageAccumulator.addResponse(response);
          continue;
        }

        for (const call of computerCalls) {
          if (call.pending_safety_checks?.length) {
            const messages = call.pending_safety_checks.map((check) => check.message ?? check.code ?? check.id);
            run.report.summary = `Stopped because the model requested a computer safety check: ${messages.join("; ")}`;
            finished = true;
            break;
          }

          const actions = normalizeComputerActions(call);
          const batchActions: ComputerAction[] = actions.length > 0 ? actions : [{ type: "screenshot" }];
          const actionStartIndex = controller.actionCount();

          for (const action of batchActions) {
            if (controller.hasReachedStepLimit()) {
              break;
            }

            const result = await controller.executeComputerAction(action);
            consecutiveFailures = result.result === "failed" ? consecutiveFailures + 1 : 0;
          }

          const step = Math.max(1, controller.actionCount());
          const screenshot = await controller.captureStepScreenshot(step);
          controller.attachStepScreenshotToActions(actionStartIndex, screenshot.screenshotUrl);
          const screenshotNote = noteForScreenshot(pendingStepNote, batchActions);
          controller.recordVisitedScreenFromStep(screenshot, screenshotNote);

          if (!isScreenshotOnlyBatch(batchActions)) {
            pendingStepNote = undefined;
          }

          if (consecutiveFailures >= maxConsecutiveActionFailures) {
            run.report.summary = `Stopped after ${maxConsecutiveActionFailures} consecutive failed computer actions.`;
            finished = true;
            break;
          }

          if (controller.hasReachedStepLimit()) {
            run.report.summary =
              run.report.summary || `Stopped after reaching the maxSteps limit of ${run.input.maxSteps}.`;
            finished = true;
            break;
          }

          const screenshotBase64 = await controller.readScreenshotBase64(screenshot.screenshotPath);
          response = await this.getClient().responses.create({
            model: this.options.model,
            tools: computerUseTools() as never,
            previous_response_id: response.id,
            input: [
              ...functionOutputs,
              {
                type: "computer_call_output",
                call_id: call.call_id,
                output: {
                  type: "computer_screenshot",
                  image_url: `data:image/png;base64,${screenshotBase64}`,
                  detail: "original"
                }
              }
            ] as never
          });
          usageAccumulator.addResponse(response);
        }
      }

      if (!run.report.summary) {
        run.report.summary = "Computer exploration finished without a model-provided summary.";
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
      run.report.summary = `Computer exploration failed: ${message}`;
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

  private requireApiKeyUnlessClientInjected(): void {
    if (!this.options.client && !process.env.OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY is required to execute exploration runs");
    }
  }

  private getClient(): ComputerUseClient {
    this.client ??= this.options.client ?? new OpenAI();
    return this.client;
  }

  private createController(run: ExplorerRun): ComputerUseController {
    return (
      this.options.controllerFactory?.(run) ??
      new BrowserController({
        run,
        runStore: this.options.runStore,
        publicBaseUrl: this.options.publicBaseUrl
      })
    );
  }

  private handleFunctionCall(run: ExplorerRun, call: FunctionCallItem): FunctionCallHandling {
    if (call.name !== "agent_note") {
      return {
        output: {
          type: "function_call_output",
          call_id: call.call_id,
          output: JSON.stringify({ ok: false, message: `Unknown function: ${call.name}` })
        }
      };
    }

    const args = parseToolArguments(call.arguments);
    const message = compactNote(String(args.message ?? ""));
    if (message) {
      this.options.runStore.appendEvent(run.runId, "agent_note", {
        message
      });
    }

    return {
      output: {
        type: "function_call_output",
        call_id: call.call_id,
        output: JSON.stringify({ ok: true })
      },
      note: message || undefined
    };
  }
}

function computerUseTools(): Record<string, unknown>[] {
  return [
    {
      type: "computer"
    },
    {
      type: "function",
      name: "agent_note",
      description:
        "Stream one concise, user-facing sentence describing the next QA action in product terms before using the browser.",
      parameters: {
        type: "object",
        properties: {
          message: {
            type: "string",
            description:
              "Short present-tense QA step, e.g. 'Trying to add a book', 'Opening an existing book', or 'Checking the search filter'."
          }
        },
        required: ["message"],
        additionalProperties: false
      },
      strict: true
    }
  ];
}

function buildSystemPrompt(run: ExplorerRun): string {
  return [
    "You are an autonomous QA explorer for public single-page web apps.",
    "Operate the browser visually with the computer tool. Request a screenshot before taking any interactive action.",
    "Before each meaningful batch of browser actions, call agent_note with a concise user-facing step in product terms.",
    "Good agent_note examples: 'Trying to add a book', 'Opening an existing book', 'Checking the search field', 'Looking for runtime errors after submitting the form'.",
    "Do not mention raw coordinates, key names, implementation details, or the computer tool in agent_note messages.",
    "Your goal is to discover meaningful screens, exercise safe user flows, and report browser/runtime problems.",
    "Stay inside same-origin safe mode. If navigation is blocked or reversed, continue inside the starting app.",
    "Exercise harmless same-origin form flows with synthetic data, including add/create/search/filter forms.",
    "When a visible add/create form exists, prioritize filling required fields and submitting it early with harmless test values.",
    "Avoid destructive-looking actions such as delete, remove, checkout, pay, confirm payment, save changes, or logout.",
    "Prefer navigation controls, tabs, menus, dialogs, filters, read-only exploration, and safe create flows.",
    `Stop after at most ${run.input.maxSteps} actions and ${run.input.maxScreens} selected report screenshots.`,
    "When you are done, respond with a concise user-readable report summary and stop using the computer tool.",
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

function summarizeBatch(actions: ComputerAction[]): string {
  const summary = actions.map(describeComputerAction).join("; ");
  return summary ? `After ${summary}.` : "Captured current browser state.";
}

function noteForScreenshot(note: string | undefined, actions: ComputerAction[]): string {
  if (note) {
    return note.endsWith(".") ? note : `${note}.`;
  }

  return summarizeBatch(actions);
}

function isScreenshotOnlyBatch(actions: ComputerAction[]): boolean {
  return actions.length > 0 && actions.every((action) => action.type === "screenshot");
}

function lastDefined<T>(values: Array<T | undefined>): T | undefined {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (values[index] !== undefined) {
      return values[index];
    }
  }

  return undefined;
}

function extractOutputText(response: unknown): string | undefined {
  const maybeText = (response as { output_text?: unknown }).output_text;
  return typeof maybeText === "string" && maybeText.trim() ? maybeText : undefined;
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

function parseToolArguments(rawArguments: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(rawArguments || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function compactNote(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 180);
}
