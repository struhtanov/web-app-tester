import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RunStore } from "../src/runs/runStore.ts";

describe("RunStore", () => {
  it("persists runs, reports, and events in SQLite", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "web-explorer-store-"));
    const runsDir = path.join(root, "runs");
    const databasePath = path.join(root, "runs.sqlite");

    const firstStore = new RunStore(runsDir, databasePath);
    const run = await firstStore.createRun({
      url: "https://example.com",
      description: "Example app",
      agentMode: "computer",
      maxSteps: 4,
      maxScreens: 2
    });
    firstStore.setStatus(run.runId, "running");
    run.report.summary = "Persisted summary";
    run.report.visitedScreens.push({
      screenId: "screen_1",
      url: "https://example.com",
      title: "Example",
      screenshotUrl: `/runs/${run.runId}/screenshots/screen_1.png`,
      screenshotPath: path.join(run.outputDir, "screenshots", "screen_1.png"),
      capturedAt: new Date().toISOString()
    });
    firstStore.appendEvent(run.runId, "action", {
      type: "click",
      target: "Settings"
    });
    firstStore.setStatus(run.runId, "completed");
    await firstStore.persistReport(run.runId);
    firstStore.close();

    const secondStore = new RunStore(runsDir, databasePath);
    const persistedRun = secondStore.getRequiredRun(run.runId);
    const persistedEvents = secondStore.listEvents(run.runId);
    const runs = secondStore.listRuns();

    expect(persistedRun.status).toBe("completed");
    expect(persistedRun.report.summary).toBe("Persisted summary");
    expect(persistedRun.report.visitedScreens).toHaveLength(1);
    expect(persistedEvents.map((event) => event.event)).toEqual(["run_queued", "action"]);
    expect(runs[0]).toMatchObject({
      runId: run.runId,
      status: "completed",
      url: "https://example.com",
      agentMode: "computer",
      screenCount: 1
    });

    secondStore.close();
  });
});
