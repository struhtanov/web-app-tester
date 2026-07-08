export type RunStatus = "queued" | "running" | "completed" | "failed";

export interface CreateRunInput {
  url: string;
  description?: string;
  maxSteps: number;
  maxScreens: number;
}

export interface BrowserConsoleEntry {
  level: "error" | "warning";
  message: string;
  url?: string;
  lineNumber?: number;
  timestamp: string;
}

export interface PageErrorEntry {
  message: string;
  stack?: string;
  timestamp: string;
}

export interface FailedRequestEntry {
  url: string;
  method: string;
  resourceType?: string;
  status?: number;
  statusText?: string;
  failureText?: string;
  timestamp: string;
}

export interface VisitedScreen {
  screenId: string;
  url: string;
  title: string;
  screenshotUrl: string;
  screenshotPath: string;
  capturedAt: string;
  note?: string;
}

export interface ActionTraceEntry {
  step: number;
  type: string;
  target?: string;
  input?: string;
  result: "ok" | "blocked" | "failed";
  message?: string;
  url: string;
  timestamp: string;
}

export interface RunReport {
  runId: string;
  status: RunStatus;
  url: string;
  description?: string;
  visitedScreens: VisitedScreen[];
  actions: ActionTraceEntry[];
  consoleErrors: BrowserConsoleEntry[];
  pageErrors: PageErrorEntry[];
  failedRequests: FailedRequestEntry[];
  summary: string;
  startedAt: string;
  finishedAt?: string;
}

export interface ExplorerRun {
  runId: string;
  status: RunStatus;
  input: CreateRunInput;
  outputDir: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  report: RunReport;
}

export interface RunSummary {
  runId: string;
  status: RunStatus;
  url: string;
  description?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  screenCount: number;
  errorCount: number;
  summary: string;
}

export type RunEventName =
  | "run_queued"
  | "run_started"
  | "observation"
  | "screenshot"
  | "action"
  | "error_detected"
  | "run_finished"
  | "run_failed";

export interface RunEvent<T = unknown> {
  id: number;
  runId: string;
  event: RunEventName;
  data: T;
  timestamp: string;
}

export interface ElementSnapshot {
  elementId: string;
  tag: string;
  role?: string | null;
  name: string;
  href?: string | null;
  disabled: boolean;
  visible: boolean;
}

export interface PageObservation {
  url: string;
  title: string;
  bodyText: string;
  elements: ElementSnapshot[];
  errorsSinceLastObservation: {
    consoleErrors: BrowserConsoleEntry[];
    pageErrors: PageErrorEntry[];
    failedRequests: FailedRequestEntry[];
  };
}

export interface RunExecutor {
  execute(run: ExplorerRun): Promise<void>;
}
