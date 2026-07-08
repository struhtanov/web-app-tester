export type RunStatus = "queued" | "running" | "completed" | "failed";
export type AgentMode = "computer" | "legacy";

export interface CreateRunInput {
  url: string;
  description?: string;
  maxSteps: number;
  maxScreens: number;
  agentMode?: AgentMode;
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
  x?: number;
  y?: number;
  button?: string;
  deltaX?: number;
  deltaY?: number;
  key?: string;
  stepScreenshotUrl?: string;
}

export interface RunTokenUsage {
  model: string;
  responseCount: number;
  inputTokens: number;
  cachedInputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
}

export interface RunPricing {
  sourceUrl: string;
  fetchedAt: string;
  inputPer1MUsd: number;
  cachedInputPer1MUsd: number;
  outputPer1MUsd: number;
  currency: "USD";
}

export interface RunCostEstimate {
  inputUsd: number;
  cachedInputUsd: number;
  outputUsd: number;
  totalUsd: number;
  currency: "USD";
}

export interface RunBilling {
  usage: RunTokenUsage;
  pricing?: RunPricing;
  estimatedCost?: RunCostEstimate;
  note?: string;
}

export interface RunReport {
  runId: string;
  status: RunStatus;
  url: string;
  description?: string;
  agentMode?: AgentMode;
  visitedScreens: VisitedScreen[];
  actions: ActionTraceEntry[];
  consoleErrors: BrowserConsoleEntry[];
  pageErrors: PageErrorEntry[];
  failedRequests: FailedRequestEntry[];
  billing?: RunBilling;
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
  agentMode?: AgentMode;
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
  | "agent_note"
  | "screenshot"
  | "step_screenshot"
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
