import fs from "node:fs/promises";
import { type AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.ts";
import { RunStore } from "../src/runs/runStore.ts";
import type { ExplorerRun, RunExecutor, VisitedScreen } from "../src/types.ts";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
  "base64"
);

describe("run API", () => {
  it("serves the static client at the root path", async () => {
    const { baseUrl, server } = await createTestApp();

    try {
      const response = await request(baseUrl).get("/");

      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toContain("text/html");
      expect(response.text).toContain("Web App Explorer");
      expect(response.text).toContain("src/main.tsx");
    } finally {
      await closeServer(server);
    }
  });

  it("validates create-run requests", async () => {
    const { baseUrl, server } = await createTestApp();

    try {
      const response = await request(baseUrl).post("/runs").send({
        url: "ftp://example.com"
      });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("Invalid request body");
    } finally {
      await closeServer(server);
    }
  });

  it("validates create-run agent modes", async () => {
    const { baseUrl, server } = await createTestApp();

    try {
      const response = await request(baseUrl).post("/runs").send({
        url: "https://example.com",
        agentMode: "unknown"
      });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("Invalid request body");
    } finally {
      await closeServer(server);
    }
  });

  it("creates a run, exposes SSE events, serves screenshots, and returns the report", async () => {
    const { baseUrl, server } = await createTestApp();

    try {
      const createResponse = await request(baseUrl).post("/runs").send({
        url: "https://example.com",
        description: "Example public SPA",
        agentMode: "legacy",
        maxSteps: 5,
        maxScreens: 2
      });

      expect(createResponse.status).toBe(202);
      expect(createResponse.body.runId).toMatch(/^run_/);
      const runId = createResponse.body.runId as string;

      const eventResponse = await request(baseUrl).get(`/runs/${runId}/events`);
      expect(eventResponse.status).toBe(200);
      expect(eventResponse.text).toContain("event: run_started");
      expect(eventResponse.text).toContain("event: screenshot");
      expect(eventResponse.text).toContain("event: run_finished");
      expect(eventResponse.text).toContain("Fake exploration complete.");

      const reportResponse = await request(baseUrl).get(`/runs/${runId}/report`);
      expect(reportResponse.status).toBe(200);
      expect(reportResponse.body.status).toBe("completed");
      expect(reportResponse.body.agentMode).toBe("legacy");
      expect(reportResponse.body.visitedScreens).toHaveLength(1);
      expect(reportResponse.body.summary).toBe("Fake exploration complete.");

      const runsResponse = await request(baseUrl).get("/runs");
      expect(runsResponse.status).toBe(200);
      expect(runsResponse.body.runs).toHaveLength(1);
      expect(runsResponse.body.runs[0]).toMatchObject({
        runId,
        status: "completed",
        url: "https://example.com",
        screenCount: 1
      });

      const screenshotResponse = await request(baseUrl).get(`/runs/${runId}/screenshots/screen_1.png`);
      expect(screenshotResponse.status).toBe(200);
      expect(screenshotResponse.headers["content-type"]).toBe("image/png");
    } finally {
      await closeServer(server);
    }
  });
});

async function createTestApp() {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), "web-explorer-test-"));
  const runStore = new RunStore(runsDir);
  const runExecutor: RunExecutor = {
    async execute(run: ExplorerRun) {
      runStore.setStatus(run.runId, "running");
      runStore.appendEvent(run.runId, "run_started", {
        runId: run.runId,
        url: run.input.url
      });

      const screenshotPath = path.join(run.outputDir, "screenshots", "screen_1.png");
      await fs.writeFile(screenshotPath, onePixelPng);

      const screen: VisitedScreen = {
        screenId: "screen_1",
        url: run.input.url,
        title: "Example",
        screenshotUrl: `/runs/${run.runId}/screenshots/screen_1.png`,
        screenshotPath,
        capturedAt: new Date().toISOString(),
        note: "Fake screenshot"
      };
      run.report.visitedScreens.push(screen);
      runStore.appendEvent(run.runId, "screenshot", screen);

      run.report.summary = "Fake exploration complete.";
      runStore.setStatus(run.runId, "completed");
      await runStore.persistReport(run.runId);
      runStore.appendEvent(run.runId, "run_finished", {
        runId: run.runId,
        summary: run.report.summary,
        reportUrl: `/runs/${run.runId}/report`
      });
    }
  };

  const staticDir = path.join(runsDir, "client-dist");
  await fs.mkdir(staticDir);
  await fs.writeFile(
    path.join(staticDir, "index.html"),
    '<!doctype html><html><head><title>Web App Explorer</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>'
  );

  const server = createServer(createApp({ runStore, runExecutor, staticDir }));
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    server
  };
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}
