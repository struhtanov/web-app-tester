import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ComputerUseRunExecutor } from "../src/explorer/computerUseRunExecutor.ts";
import { RunStore } from "../src/runs/runStore.ts";
import type { ActionTraceEntry, ExplorerRun, VisitedScreen } from "../src/types.ts";
import type { ComputerAction } from "../src/explorer/computerActions.ts";
import type { StepScreenshot } from "../src/explorer/browserController.ts";

describe("ComputerUseRunExecutor", () => {
  it("runs mocked computer calls and stores step screenshots in the report", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "web-explorer-computer-"));
    const runStore = new RunStore(path.join(root, "runs"), path.join(root, "runs.sqlite"));
    const run = await runStore.createRun({
      url: "https://example.com",
      agentMode: "computer",
      maxSteps: 5,
      maxScreens: 3
    });

    const responses = [
      {
        id: "response_1",
        output: [
          {
            type: "function_call",
            name: "agent_note",
            call_id: "note_1",
            arguments: JSON.stringify({ message: "Trying to add a book" })
          },
          {
            type: "computer_call",
            call_id: "call_1",
            actions: [
              { type: "click", x: 10, y: 20, button: "left" },
              { type: "type", text: "Book" },
              { type: "scroll", x: 30, y: 40, scrollY: 500 }
            ]
          }
        ]
      },
      {
        id: "response_2",
        output: [],
        output_text: "Mocked computer run complete."
      }
    ];

    const executor = new ComputerUseRunExecutor({
      runStore,
      model: "mock-model",
      publicBaseUrl: "",
      client: {
        responses: {
          async create() {
            const response = responses.shift();
            if (!response) {
              throw new Error("No mocked response left");
            }
            return response;
          }
        }
      },
      controllerFactory: (currentRun) => new FakeComputerController(currentRun, runStore)
    });

    await executor.execute(run);

    expect(run.status).toBe("completed");
    expect(run.report.summary).toBe("Mocked computer run complete.");
    expect(run.report.actions.map((action) => action.type)).toEqual([
      "computer_click",
      "computer_type",
      "computer_scroll"
    ]);
    expect(run.report.actions.every((action) => action.stepScreenshotUrl)).toBe(true);
    expect(run.report.visitedScreens.length).toBeGreaterThanOrEqual(2);
    expect(run.report.visitedScreens[1]?.note).toBe("Trying to add a book.");
    const events = runStore.listEvents(run.runId);
    expect(events.map((event) => event.event)).toContain("agent_note");
    expect(events.map((event) => event.event)).toContain("step_screenshot");
    expect(events.find((event) => event.event === "agent_note")?.data).toEqual({
      message: "Trying to add a book"
    });

    runStore.close();
  });
});

class FakeComputerController {
  private closed = false;
  private actionStep = 0;

  constructor(
    private readonly run: ExplorerRun,
    private readonly runStore: RunStore
  ) {}

  async start(): Promise<void> {}

  async close(): Promise<void> {
    this.closed = true;
  }

  async captureStepScreenshot(step: number): Promise<StepScreenshot> {
    const filename = `step_${step}.png`;
    const screenshotPath = path.join(this.run.outputDir, "screenshots", filename);
    await fs.writeFile(screenshotPath, "fake png");
    const screenshot: StepScreenshot = {
      step,
      url: this.run.input.url,
      title: "Mock app",
      screenshotUrl: `/runs/${this.run.runId}/screenshots/${filename}`,
      screenshotPath,
      capturedAt: new Date().toISOString()
    };
    this.runStore.appendEvent(this.run.runId, "step_screenshot", screenshot);
    return screenshot;
  }

  recordVisitedScreenFromStep(screenshot: StepScreenshot, note: string): void {
    const screen: VisitedScreen = {
      screenId: `screen_${this.run.report.visitedScreens.length + 1}`,
      url: screenshot.url,
      title: screenshot.title,
      screenshotUrl: screenshot.screenshotUrl,
      screenshotPath: screenshot.screenshotPath,
      capturedAt: screenshot.capturedAt,
      note
    };
    this.run.report.visitedScreens.push(screen);
    this.runStore.appendEvent(this.run.runId, "screenshot", screen);
  }

  hasReachedStepLimit(): boolean {
    return this.run.report.actions.length >= this.run.input.maxSteps || this.closed;
  }

  actionCount(): number {
    return this.run.report.actions.length;
  }

  async executeComputerAction(action: ComputerAction): Promise<ActionTraceEntry> {
    this.actionStep += 1;
    const entry: ActionTraceEntry = {
      step: this.actionStep,
      type: `computer_${action.type}`,
      target: action.type,
      input: action.type === "type" ? action.text : undefined,
      result: "ok",
      url: this.run.input.url,
      timestamp: new Date().toISOString()
    };
    this.run.report.actions.push(entry);
    this.runStore.appendEvent(this.run.runId, "action", entry);
    return entry;
  }

  attachStepScreenshotToActions(startIndex: number, screenshotUrl: string): void {
    for (const action of this.run.report.actions.slice(startIndex)) {
      action.stepScreenshotUrl = screenshotUrl;
    }
  }

  async readScreenshotBase64(): Promise<string> {
    return Buffer.from("fake png").toString("base64");
  }
}
