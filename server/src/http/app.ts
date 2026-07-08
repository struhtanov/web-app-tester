import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import { createRunSchema } from "./validation.ts";
import { prepareSseResponse, writeSseEvent } from "./sse.ts";
import { RunStore } from "../runs/runStore.ts";
import type { RunExecutor } from "../types.ts";

export interface CreateAppOptions {
  runStore: RunStore;
  runExecutor: RunExecutor;
  staticDir?: string;
}

export function createApp({ runStore, runExecutor, staticDir = path.resolve("client", "dist") }: CreateAppOptions): express.Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/runs", (_req, res) => {
    res.json({
      runs: runStore.listRuns()
    });
  });

  app.post("/runs", async (req, res, next) => {
    try {
      const input = createRunSchema.parse(req.body);
      const run = await runStore.createRun(input);

      void runExecutor.execute(run).catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        runStore.setStatus(run.runId, "failed", message);
        runStore.appendEvent(run.runId, "run_failed", { runId: run.runId, message });
        await runStore.persistReport(run.runId).catch(() => undefined);
      });

      res.status(202).json({ runId: run.runId });
    } catch (error) {
      next(error);
    }
  });

  app.get("/runs/:runId/events", (req, res, next) => {
    try {
      const run = runStore.getRun(req.params.runId);
      if (!run) {
        res.status(404).json({ error: "Run not found" });
        return;
      }

      prepareSseResponse(res);
      let lastSentEventId = 0;
      const heartbeat = setInterval(() => {
        res.write(": heartbeat\n\n");
      }, 15000);

      const unsubscribe = runStore.subscribe(run.runId, (event) => {
        if (event.id <= lastSentEventId) {
          return;
        }

        writeSseEvent(res, event);
        lastSentEventId = event.id;
        if (event.event === "run_finished" || event.event === "run_failed") {
          clearInterval(heartbeat);
          unsubscribe();
          res.end();
        }
      });

      let sentTerminalEvent = false;
      for (const event of runStore.listEvents(run.runId)) {
        writeSseEvent(res, event);
        lastSentEventId = event.id;
        sentTerminalEvent = event.event === "run_finished" || event.event === "run_failed" || sentTerminalEvent;
      }

      if (sentTerminalEvent) {
        clearInterval(heartbeat);
        unsubscribe();
        res.end();
        return;
      }

      req.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/runs/:runId/report", (req, res) => {
    const run = runStore.getRun(req.params.runId);
    if (!run) {
      res.status(404).json({ error: "Run not found" });
      return;
    }

    res.json(run.report);
  });

  app.get("/runs/:runId/screenshots/:filename", (req, res) => {
    const run = runStore.getRun(req.params.runId);
    if (!run) {
      res.status(404).json({ error: "Run not found" });
      return;
    }

    const filename = path.basename(req.params.filename);
    if (filename !== req.params.filename || !filename.endsWith(".png")) {
      res.status(400).json({ error: "Invalid screenshot filename" });
      return;
    }

    const screenshotPath = path.join(run.outputDir, "screenshots", filename);
    if (!fs.existsSync(screenshotPath)) {
      res.status(404).json({ error: "Screenshot not found" });
      return;
    }

    res.sendFile(screenshotPath);
  });

  if (fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof ZodError) {
      res.status(400).json({
        error: "Invalid request body",
        details: error.issues
      });
      return;
    }

    const message = error instanceof Error ? error.message : "Unexpected error";
    res.status(500).json({ error: message });
  });

  return app;
}
