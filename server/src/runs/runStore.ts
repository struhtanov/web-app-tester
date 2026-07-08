import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import type {
  CreateRunInput,
  ExplorerRun,
  RunEvent,
  RunEventName,
  RunReport,
  RunStatus,
  RunSummary
} from "../types.ts";

interface RunRecord {
  run: ExplorerRun;
  events: RunEvent[];
  emitter: EventEmitter;
  nextEventId: number;
}

interface RunRow {
  run_id: string;
  status: RunStatus;
  url: string;
  description: string | null;
  agent_mode?: string | null;
  max_steps: number;
  max_screens: number;
  output_dir: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  report_json: string;
}

interface EventRow {
  event_id: number;
  run_id: string;
  event: RunEventName;
  data_json: string;
  timestamp: string;
}

export class RunStore {
  private readonly records = new Map<string, RunRecord>();
  private readonly db: Database.Database;
  private readonly runsDir: string;

  constructor(
    runsDir: string,
    databasePath = path.join(runsDir, "runs.sqlite")
  ) {
    this.runsDir = runsDir;
    fs.mkdirSync(runsDir, { recursive: true });
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.db = new Database(databasePath);
    this.db.pragma("journal_mode = WAL");
    this.migrate();
  }

  async createRun(input: CreateRunInput): Promise<ExplorerRun> {
    const normalizedInput: CreateRunInput = {
      ...input,
      agentMode: input.agentMode ?? "computer"
    };
    const runId = `run_${crypto.randomUUID().replaceAll("-", "")}`;
    const createdAt = new Date().toISOString();
    const outputDir = path.join(this.runsDir, runId);

    await fsPromises.mkdir(path.join(outputDir, "screenshots"), { recursive: true });

    const report: RunReport = {
      runId,
      status: "queued",
      url: normalizedInput.url,
      description: normalizedInput.description,
      agentMode: normalizedInput.agentMode,
      visitedScreens: [],
      actions: [],
      consoleErrors: [],
      pageErrors: [],
      failedRequests: [],
      summary: "",
      startedAt: createdAt
    };

    const run: ExplorerRun = {
      runId,
      status: "queued",
      input: normalizedInput,
      outputDir,
      createdAt,
      report
    };

    this.insertRun(run);
    this.records.set(runId, {
      run,
      events: [],
      emitter: new EventEmitter(),
      nextEventId: 1
    });

    this.appendEvent(runId, "run_queued", { runId, url: normalizedInput.url });
    return run;
  }

  getRun(runId: string): ExplorerRun | undefined {
    const existing = this.records.get(runId)?.run;
    if (existing) {
      return existing;
    }

    const row = this.db.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId) as RunRow | undefined;
    if (!row) {
      return undefined;
    }

    const record = this.createRecordFromRow(row);
    this.records.set(runId, record);
    return record.run;
  }

  listRuns(limit = 50): RunSummary[] {
    const rows = this.db
      .prepare("SELECT * FROM runs ORDER BY created_at DESC LIMIT ?")
      .all(limit) as RunRow[];

    return rows.map((row) => {
      const run = this.runFromRow(row);
      return {
        runId: run.runId,
        status: run.status,
        url: run.input.url,
        description: run.input.description,
        agentMode: run.input.agentMode ?? "computer",
        createdAt: run.createdAt,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        screenCount: run.report.visitedScreens.length,
        errorCount:
          run.report.consoleErrors.length + run.report.pageErrors.length + run.report.failedRequests.length,
        summary: run.report.summary
      };
    });
  }

  listEvents(runId: string): RunEvent[] {
    const record = this.getRun(runId) ? this.getRecord(runId) : undefined;
    if (record) {
      return record.events;
    }

    return [];
  }

  subscribe(runId: string, listener: (event: RunEvent) => void): () => void {
    const record = this.getRecord(runId);
    record.emitter.on("event", listener);
    return () => record.emitter.off("event", listener);
  }

  appendEvent<T>(runId: string, event: RunEventName, data: T): RunEvent<T> {
    const record = this.getRecord(runId);
    const runEvent: RunEvent<T> = {
      id: record.nextEventId,
      runId,
      event,
      data,
      timestamp: new Date().toISOString()
    };

    record.nextEventId += 1;
    record.events.push(runEvent);
    this.db
      .prepare(
        [
          "INSERT INTO run_events (run_id, event_id, event, data_json, timestamp)",
          "VALUES (?, ?, ?, ?, ?)"
        ].join(" ")
      )
      .run(runId, runEvent.id, event, JSON.stringify(data), runEvent.timestamp);
    record.emitter.emit("event", runEvent);
    return runEvent;
  }

  setStatus(runId: string, status: RunStatus, error?: string): ExplorerRun {
    const record = this.getRecord(runId);
    record.run.status = status;
    record.run.report.status = status;

    if (status === "running" && !record.run.startedAt) {
      record.run.startedAt = new Date().toISOString();
      record.run.report.startedAt = record.run.startedAt;
    }

    if (status === "completed" || status === "failed") {
      record.run.finishedAt = new Date().toISOString();
      record.run.report.finishedAt = record.run.finishedAt;
    }

    if (error) {
      record.run.error = error;
    }

    this.updateRun(record.run);
    return record.run;
  }

  async persistReport(runId: string): Promise<void> {
    const run = this.getRequiredRun(runId);
    await fsPromises.writeFile(path.join(run.outputDir, "report.json"), JSON.stringify(run.report, null, 2));
    this.updateRun(run);
  }

  getRequiredRun(runId: string): ExplorerRun {
    const run = this.getRun(runId);
    if (!run) {
      throw new Error(`Unknown run: ${runId}`);
    }
    return run;
  }

  close(): void {
    this.db.close();
  }

  private getRecord(runId: string): RunRecord {
    const existing = this.records.get(runId);
    if (existing) {
      return existing;
    }

    const run = this.getRun(runId);
    if (!run) {
      throw new Error(`Unknown run: ${runId}`);
    }

    const record = this.records.get(runId);
    if (!record) {
      throw new Error(`Unable to load run record: ${runId}`);
    }

    return record;
  }

  private createRecordFromRow(row: RunRow): RunRecord {
    const events = this.eventsForRun(row.run_id);
    const maxEventId = events.reduce((max, event) => Math.max(max, event.id), 0);

    return {
      run: this.runFromRow(row),
      events,
      emitter: new EventEmitter(),
      nextEventId: maxEventId + 1
    };
  }

  private eventsForRun(runId: string): RunEvent[] {
    const rows = this.db
      .prepare("SELECT * FROM run_events WHERE run_id = ? ORDER BY event_id ASC")
      .all(runId) as EventRow[];

    return rows.map((row) => ({
      id: row.event_id,
      runId: row.run_id,
      event: row.event,
      data: JSON.parse(row.data_json) as unknown,
      timestamp: row.timestamp
    }));
  }

  private runFromRow(row: RunRow): ExplorerRun {
    const report = JSON.parse(row.report_json) as RunReport;

    return {
      runId: row.run_id,
      status: row.status,
      input: {
        url: row.url,
        description: row.description ?? undefined,
        maxSteps: row.max_steps,
        maxScreens: row.max_screens,
        agentMode: normalizeAgentMode(row.agent_mode)
      },
      outputDir: row.output_dir,
      createdAt: row.created_at,
      startedAt: row.started_at ?? undefined,
      finishedAt: row.finished_at ?? undefined,
      error: row.error ?? undefined,
      report
    };
  }

  private insertRun(run: ExplorerRun): void {
    this.db
      .prepare(
        [
          "INSERT INTO runs",
          "(run_id, status, url, description, agent_mode, max_steps, max_screens, output_dir, created_at, started_at, finished_at, error, report_json)",
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ].join(" ")
      )
      .run(
        run.runId,
        run.status,
        run.input.url,
        run.input.description ?? null,
        run.input.agentMode ?? "computer",
        run.input.maxSteps,
        run.input.maxScreens,
        run.outputDir,
        run.createdAt,
        run.startedAt ?? null,
        run.finishedAt ?? null,
        run.error ?? null,
        JSON.stringify(run.report)
      );
  }

  private updateRun(run: ExplorerRun): void {
    this.db
      .prepare(
        [
          "UPDATE runs SET",
          "status = ?, started_at = ?, finished_at = ?, error = ?, report_json = ?",
          "WHERE run_id = ?"
        ].join(" ")
      )
      .run(
        run.status,
        run.startedAt ?? null,
        run.finishedAt ?? null,
        run.error ?? null,
        JSON.stringify(run.report),
        run.runId
      );
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        run_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        url TEXT NOT NULL,
        description TEXT,
        agent_mode TEXT NOT NULL DEFAULT 'computer',
        max_steps INTEGER NOT NULL,
        max_screens INTEGER NOT NULL,
        output_dir TEXT NOT NULL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        error TEXT,
        report_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS run_events (
        run_id TEXT NOT NULL,
        event_id INTEGER NOT NULL,
        event TEXT NOT NULL,
        data_json TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        PRIMARY KEY (run_id, event_id),
        FOREIGN KEY (run_id) REFERENCES runs(run_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_runs_created_at ON runs(created_at DESC);
    `);

    const runColumns = this.db.prepare("PRAGMA table_info(runs)").all() as Array<{ name: string }>;
    if (!runColumns.some((column) => column.name === "agent_mode")) {
      this.db.exec("ALTER TABLE runs ADD COLUMN agent_mode TEXT NOT NULL DEFAULT 'computer'");
    }
  }
}

function normalizeAgentMode(value: string | null | undefined): CreateRunInput["agentMode"] {
  return value === "legacy" ? "legacy" : "computer";
}
