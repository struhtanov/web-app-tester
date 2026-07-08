import { FormEvent, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ExternalLink, Play, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type AgentMode = "computer" | "legacy";
type RunStatus = "queued" | "running" | "completed" | "failed";
type MessageKind = "assistant" | "tool" | "error" | "user";

interface ChatMessage {
  id: string;
  kind: MessageKind;
  title: string;
  body: string;
  markdown?: boolean;
}

interface RunListItem {
  runId: string;
  url: string;
  status: RunStatus;
  agentMode?: AgentMode;
  screenCount: number;
  errorCount: number;
}

interface Screenshot {
  screenId?: string;
  title?: string;
  note?: string;
  url?: string;
  screenshotUrl: string;
}

interface BrowserError {
  message?: string;
  source?: string;
  url?: string;
  status?: number;
  failureText?: string;
}

interface Report {
  runId: string;
  url: string;
  status: RunStatus;
  agentMode?: AgentMode;
  summary?: string;
  billing?: RunBilling;
  visitedScreens?: Screenshot[];
  actions?: ActionTrace[];
  consoleErrors?: BrowserError[];
  pageErrors?: BrowserError[];
  failedRequests?: BrowserError[];
}

interface RunTokenUsage {
  model: string;
  responseCount: number;
  inputTokens: number;
  cachedInputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
}

interface RunPricing {
  sourceUrl: string;
  fetchedAt: string;
  inputPer1MUsd: number;
  cachedInputPer1MUsd: number;
  outputPer1MUsd: number;
  currency: "USD";
}

interface RunCostEstimate {
  inputUsd: number;
  cachedInputUsd: number;
  outputUsd: number;
  totalUsd: number;
  currency: "USD";
}

interface RunBilling {
  usage: RunTokenUsage;
  pricing?: RunPricing;
  estimatedCost?: RunCostEstimate;
  note?: string;
}

interface ActionTrace {
  type?: string;
  target?: string;
  result?: string;
  input?: string;
  x?: number;
  y?: number;
  deltaX?: number;
  deltaY?: number;
  message?: string;
}

const eventNames = [
  "run_queued",
  "run_started",
  "observation",
  "agent_note",
  "screenshot",
  "step_screenshot",
  "action",
  "error_detected",
  "run_finished",
  "run_failed"
] as const;

function App() {
  const [url, setUrl] = useState("http://localhost:5174/");
  const [description, setDescription] = useState("");
  const [agentMode, setAgentMode] = useState<AgentMode>("computer");
  const [maxSteps, setMaxSteps] = useState(50);
  const [maxScreens, setMaxScreens] = useState(8);
  const [status, setStatus] = useState("Idle");
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "ready",
      kind: "assistant",
      title: "Ready",
      body: "Send me a URL and I will open it in a browser, explore it, and stream what I find here."
    }
  ]);
  const [screenshots, setScreenshots] = useState<Screenshot[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [billing, setBilling] = useState<RunBilling>();
  const [isStarting, setIsStarting] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);
  const chatFeedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void loadRuns();

    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  useEffect(() => {
    chatFeedRef.current?.lastElementChild?.scrollIntoView({ block: "end" });
  }, [messages]);

  async function loadRuns() {
    const response = await fetch("/runs");
    if (!response.ok) {
      return;
    }

    const data = (await response.json()) as { runs?: RunListItem[] };
    setRuns(data.runs ?? []);
  }

  async function startRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetLiveView();
    addMessage("assistant", "Starting", "I am creating a browser run and will stream each step here.");
    setIsStarting(true);
    setStatus("Creating run");

    try {
      const response = await fetch("/runs", {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify({
          url: url.trim(),
          description: description.trim() || undefined,
          maxSteps,
          maxScreens,
          agentMode
        })
      });

      if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        throw new Error(details.error ?? `Request failed with HTTP ${response.status}`);
      }

      const data = (await response.json()) as { runId: string };
      setSelectedRunId(data.runId);
      await loadRuns();
      openEventStream(data.runId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus("Failed");
      addMessage("error", "Could not start", message);
      addError(message);
      setIsStarting(false);
    }
  }

  function openEventStream(runId: string) {
    eventSourceRef.current?.close();
    const eventSource = new EventSource(`/runs/${runId}/events`);
    eventSourceRef.current = eventSource;
    setStatus("Running");

    for (const eventName of eventNames) {
      eventSource.addEventListener(eventName, (message) => {
        const data = parseEventData(message.data);
        handleRunEvent(eventName, data);
      });
    }

    eventSource.onerror = () => {
      setStatus((current) => {
        if (current === "Completed" || current === "Failed") {
          return current;
        }

        addMessage("error", "Disconnected", "The live stream disconnected before the run finished.");
        setIsStarting(false);
        return "Disconnected";
      });
    };
  }

  function handleRunEvent(eventName: (typeof eventNames)[number], data: Record<string, any>) {
    renderEventAsMessage(eventName, data);

    if (eventName === "screenshot") {
      addScreenshot(data as Screenshot);
    }

    if (eventName === "error_detected") {
      addError(`${data.source ?? "browser"}: ${data.message ?? data.url ?? "Unknown error"}`);
    }

    if (eventName === "run_finished") {
      setBilling((data.billing as RunBilling | undefined) ?? undefined);
      setStatus("Completed");
      setIsStarting(false);
      eventSourceRef.current?.close();
      void loadRuns();
    }

    if (eventName === "run_failed") {
      setBilling((data.billing as RunBilling | undefined) ?? undefined);
      setStatus("Failed");
      addError(data.message ?? "Run failed");
      setIsStarting(false);
      eventSourceRef.current?.close();
      void loadRuns();
    }
  }

  function renderEventAsMessage(eventName: (typeof eventNames)[number], data: Record<string, any>) {
    switch (eventName) {
      case "run_queued":
        addMessage("assistant", "Queued", `I queued a new run for ${data.url}.`);
        return;
      case "run_started":
        addMessage("assistant", "Browser opened", `I opened ${data.url}.`);
        return;
      case "agent_note":
        addMessage("assistant", "Next step", data.message || "Planning the next browser action.");
        return;
      case "action":
        if (shouldShowAction(data)) {
          addMessage("tool", humanActionTitle(data), humanActionDetail(data));
        }
        return;
      case "error_detected":
        addMessage("error", `${data.source ?? "Browser"} error`, data.message || data.url || "Unknown error");
        return;
      case "run_finished":
        addMessage("assistant", "Summary", data.summary || "Exploration finished.", true);
        return;
      case "run_failed":
        addMessage("error", "Run failed", data.message || "The exploration stopped with an error.");
        return;
      default:
        return;
    }
  }

  function addMessage(kind: MessageKind, title: string, body: string, markdown = false) {
    setMessages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        kind,
        title,
        body,
        markdown
      }
    ]);
  }

  function addScreenshot(screenshot: Screenshot) {
    setScreenshots((current) => [...current, screenshot]);
  }

  function addError(message: string) {
    setErrors((current) => [message, ...current]);
  }

  async function selectRun(runId: string) {
    eventSourceRef.current?.close();
    setSelectedRunId(runId);
    clearRunView();

    const response = await fetch(`/runs/${runId}/report`);
    if (!response.ok) {
      addMessage("error", "Could not load run", `The report request failed with HTTP ${response.status}.`);
      return;
    }

    const report = (await response.json()) as Report;
    renderReport(report);

    if (report.status === "queued" || report.status === "running") {
      openEventStream(runId);
    }
  }

  function renderReport(report: Report) {
    setStatus(capitalize(report.status ?? "unknown"));
    setBilling(report.billing);
    addMessage("assistant", "Loaded run", `Showing the saved transcript for ${report.url}.`);

    if (report.summary) {
      addMessage("assistant", "Summary", report.summary, true);
    }

    for (const action of report.actions ?? []) {
      if (shouldShowAction(action)) {
        addMessage("tool", humanActionTitle(action), humanActionDetail(action));
      }
    }

    setScreenshots(report.visitedScreens ?? []);

    for (const error of report.consoleErrors ?? []) {
      addMessage("error", "Console error", error.message ?? "Unknown console error");
      addError(`console: ${error.message ?? "Unknown console error"}`);
    }
    for (const error of report.pageErrors ?? []) {
      addMessage("error", "Page error", error.message ?? "Unknown page error");
      addError(`page: ${error.message ?? "Unknown page error"}`);
    }
    for (const error of report.failedRequests ?? []) {
      const message = `request: ${error.status ?? error.failureText ?? ""} ${error.url ?? ""}`.trim();
      addMessage("error", "Failed request", message);
      addError(message);
    }
  }

  function resetLiveView() {
    eventSourceRef.current?.close();
    setStatus("Idle");
    setSelectedRunId(undefined);
    setMessages([]);
    setScreenshots([]);
    setErrors([]);
    setBilling(undefined);
  }

  function clearRunView() {
    setStatus("Loading");
    setMessages([]);
    setScreenshots([]);
    setErrors([]);
    setBilling(undefined);
  }

  const reportUrl = selectedRunId ? `/runs/${selectedRunId}/report` : undefined;

  return (
    <main className="grid min-h-screen grid-cols-1 gap-4 bg-background p-4 text-foreground xl:grid-cols-[280px_minmax(0,1fr)_360px]">
      <aside className="min-h-0 xl:sticky xl:top-4 xl:h-[calc(100vh-2rem)]">
        <Card className="flex h-full min-h-[260px] flex-col overflow-hidden">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>Runs</CardTitle>
            <Button type="button" size="icon" onClick={() => void loadRuns()} aria-label="Refresh runs">
              <RefreshCw className="h-4 w-4" />
            </Button>
          </CardHeader>
          <CardContent className="min-h-0 flex-1 overflow-y-auto">
            <ol className="space-y-2">
              {runs.length === 0 ? (
                <li className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">No runs yet.</li>
              ) : (
                runs.map((run) => (
                  <li key={run.runId}>
                    <button
                      type="button"
                      onClick={() => void selectRun(run.runId)}
                      className={cn(
                        "w-full rounded-md border bg-card p-3 text-left transition-colors hover:bg-accent",
                        run.runId === selectedRunId && "border-primary bg-primary/10"
                      )}
                    >
                      <strong className="block truncate text-base font-bold">{run.url}</strong>
                      <span className="mt-1 block truncate text-sm font-semibold text-muted-foreground">
                        {run.status} · {run.agentMode ?? "legacy"} · {run.screenCount} screens · {run.errorCount} errors
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ol>
          </CardContent>
        </Card>
      </aside>

      <section className="flex min-h-[720px] min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-primary">Web App Explorer</p>
            <h1 className="mt-1 text-2xl font-black tracking-normal">Test a web app</h1>
          </div>
          {reportUrl ? (
            <Button asChild variant="outline">
              <a href={reportUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="h-4 w-4" />
                Open report
              </a>
            </Button>
          ) : null}
        </header>

        <form onSubmit={startRun} className="border-b p-5">
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
            <label className="grid gap-1.5">
              <span className="text-sm font-semibold">App URL</span>
              <Input
                type="url"
                required
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="http://localhost:5174/"
                autoComplete="url"
              />
            </label>
            <Button type="submit" className="self-end" disabled={isStarting}>
              <Play className="h-4 w-4" />
              Start testing
            </Button>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <span className="text-sm font-semibold">Mode</span>
            <div className="inline-flex rounded-md border bg-muted p-1">
              <button
                type="button"
                onClick={() => setAgentMode("computer")}
                className={cn(
                  "rounded px-3 py-1.5 text-sm font-semibold transition-colors",
                  agentMode === "computer" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"
                )}
              >
                Computer
              </button>
              <button
                type="button"
                onClick={() => setAgentMode("legacy")}
                className={cn(
                  "rounded px-3 py-1.5 text-sm font-semibold transition-colors",
                  agentMode === "legacy" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"
                )}
              >
                Playwright
              </button>
            </div>
          </div>

          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-bold text-primary">Advanced</summary>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <label className="grid gap-1.5 md:col-span-2">
                <span className="text-sm font-semibold">Description</span>
                <Textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Admin dashboard with projects, settings, and user management"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1.5">
                  <span className="text-sm font-semibold">Max steps</span>
                  <Input
                    type="number"
                    min={1}
                    max={80}
                    value={maxSteps}
                    onChange={(event) => setMaxSteps(Number(event.target.value))}
                  />
                </label>
                <label className="grid gap-1.5">
                  <span className="text-sm font-semibold">Max screens</span>
                  <Input
                    type="number"
                    min={1}
                    max={30}
                    value={maxScreens}
                    onChange={(event) => setMaxScreens(Number(event.target.value))}
                  />
                </label>
              </div>
            </div>
          </details>
        </form>

        <div ref={chatFeedRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {messages.map((message) => (
            <ChatBubble key={message.id} message={message} />
          ))}
        </div>
      </section>

      <aside className="grid min-h-0 gap-4 xl:sticky xl:top-4 xl:h-[calc(100vh-2rem)] xl:overflow-y-auto">
        <Card>
          <CardContent className="grid grid-cols-2 gap-px overflow-hidden p-0">
            <StatusCell label="Status" value={status} />
            <StatusCell label="Run ID" value={selectedRunId ?? "None"} />
            <StatusCell label="Screenshots" value={String(screenshots.length)} />
            <StatusCell label="Errors" value={String(errors.length)} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Usage & Cost</CardTitle>
          </CardHeader>
          <CardContent>
            {billing ? (
              <div className="space-y-2 text-sm">
                <MetricRow label="Model" value={billing.usage.model} />
                <MetricRow label="Responses" value={formatInteger(billing.usage.responseCount)} />
                <MetricRow label="Input tokens" value={formatInteger(billing.usage.inputTokens)} />
                <MetricRow label="Cached input" value={formatInteger(billing.usage.cachedInputTokens)} />
                <MetricRow label="Output tokens" value={formatInteger(billing.usage.outputTokens)} />
                {billing.usage.reasoningOutputTokens > 0 ? (
                  <MetricRow label="Reasoning output" value={formatInteger(billing.usage.reasoningOutputTokens)} />
                ) : null}
                <MetricRow label="Total tokens" value={formatInteger(billing.usage.totalTokens)} />
                {billing.estimatedCost ? (
                  <MetricRow label="Estimated cost" value={formatUsd(billing.estimatedCost.totalUsd)} emphasis />
                ) : null}
                {billing.pricing ? (
                  <p className="pt-1 text-xs text-muted-foreground">
                    Live pricing from{" "}
                    <a
                      href={billing.pricing.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-primary underline underline-offset-2"
                    >
                      OpenAI docs
                    </a>{" "}
                    ({new Date(billing.pricing.fetchedAt).toLocaleString()}).
                  </p>
                ) : null}
                {billing.note ? <p className="pt-1 text-xs text-muted-foreground">{billing.note}</p> : null}
              </div>
            ) : (
              <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">No usage data yet.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Screenshots</CardTitle>
          </CardHeader>
          <CardContent>
            {screenshots.length === 0 ? (
              <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">No screenshots yet.</p>
            ) : (
              <div className="grid gap-3">
                {screenshots.map((screen, index) => (
                  <article key={`${screen.screenshotUrl}-${index}`} className="overflow-hidden rounded-md border">
                    <img src={screen.screenshotUrl} alt={screen.title ? `Screenshot of ${screen.title}` : "Captured app screen"} />
                    <div className="p-3">
                      <strong className="block truncate">{screen.title || screen.screenId || "Screen"}</strong>
                      {screen.note || screen.url ? (
                        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{screen.note || screen.url}</p>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Errors</CardTitle>
          </CardHeader>
          <CardContent>
            {errors.length === 0 ? (
              <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">No errors yet.</p>
            ) : (
              <ul className="space-y-2">
                {errors.map((error, index) => (
                  <li key={`${error}-${index}`} className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm">
                    {error}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </aside>
    </main>
  );
}

function ChatBubble({ message }: { message: ChatMessage }) {
  return (
    <article className={cn("grid grid-cols-[44px_minmax(0,1fr)] gap-3", message.kind === "user" && "grid-cols-[minmax(0,1fr)_44px]")}>
      <div
        className={cn(
          "grid h-11 w-11 place-items-center rounded-full bg-primary text-xs font-black text-primary-foreground",
          message.kind === "tool" && "bg-violet-600",
          message.kind === "error" && "bg-destructive",
          message.kind === "user" && "col-start-2"
        )}
        aria-hidden="true"
      >
        {avatarFor(message.kind)}
      </div>
      <div
        className={cn(
          "min-w-0 rounded-lg border bg-card p-4",
          message.kind === "tool" && "border-violet-200 bg-violet-50",
          message.kind === "error" && "border-destructive/30 bg-destructive/10",
          message.kind === "user" && "col-start-1 row-start-1 bg-primary text-primary-foreground"
        )}
      >
        <strong className="mb-1.5 block break-words">{message.title}</strong>
        {message.markdown ? (
          <MarkdownSummary>{message.body}</MarkdownSummary>
        ) : (
          <p className={cn("whitespace-pre-line break-words text-muted-foreground", message.kind === "user" && "text-white/85")}>
            {message.body}
          </p>
        )}
      </div>
    </article>
  );
}

function MarkdownSummary({ children }: { children: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        h1: ({ children }) => <h1 className="mt-4 text-xl font-black first:mt-0">{children}</h1>,
        h2: ({ children }) => <h2 className="mt-4 text-lg font-black first:mt-0">{children}</h2>,
        h3: ({ children }) => <h3 className="mt-4 text-base font-black first:mt-0">{children}</h3>,
        p: ({ children }) => <p className="mb-3 break-words text-muted-foreground last:mb-0">{children}</p>,
        ul: ({ children }) => <ul className="mb-3 list-disc space-y-1 pl-5 text-muted-foreground">{children}</ul>,
        ol: ({ children }) => <ol className="mb-3 list-decimal space-y-1 pl-5 text-muted-foreground">{children}</ol>,
        li: ({ children }) => <li className="break-words">{children}</li>,
        code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 text-sm text-foreground">{children}</code>,
        strong: ({ children }) => <strong className="font-bold text-foreground">{children}</strong>
      }}
    >
      {children}
    </ReactMarkdown>
  );
}

function StatusCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 bg-card p-4">
      <span className="block text-xs font-black uppercase text-muted-foreground">{label}</span>
      <strong className="mt-1 block truncate text-base">{value}</strong>
    </div>
  );
}

function MetricRow({ label, value, emphasis = false }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("font-semibold text-foreground", emphasis && "text-base font-black")}>{value}</span>
    </div>
  );
}

function shouldShowAction(action: ActionTrace) {
  const type = String(action.type ?? "");
  return action.result === "failed" || action.result === "blocked" || !type.startsWith("computer_");
}

function humanActionTitle(action: ActionTrace) {
  const type = String(action.type ?? "action").replace(/^computer_/, "").replaceAll("_", " ");
  const result = action.result ? ` (${action.result})` : "";
  return `${capitalize(type)}${result}`;
}

function humanActionDetail(action: ActionTrace) {
  const parts = [];
  if (action.target) {
    parts.push(action.target);
  }
  if (action.input && action.type !== "computer_type") {
    parts.push(`input: ${action.input}`);
  }
  if (typeof action.x === "number" && typeof action.y === "number") {
    parts.push(`at ${action.x}, ${action.y}`);
  }
  if (typeof action.deltaX === "number" || typeof action.deltaY === "number") {
    parts.push(`scroll ${action.deltaX ?? 0}, ${action.deltaY ?? 0}`);
  }
  if (action.message) {
    parts.push(action.message);
  }
  return parts.join(" · ") || "Browser action completed.";
}

function avatarFor(kind: MessageKind) {
  switch (kind) {
    case "user":
      return "You";
    case "tool":
      return "Tool";
    case "error":
      return "Err";
    default:
      return "AI";
  }
}

function parseEventData(raw: string) {
  try {
    return JSON.parse(raw) as Record<string, any>;
  } catch {
    return {};
  }
}

function capitalize(value: string) {
  if (!value) {
    return "";
  }

  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

function formatInteger(value: number): string {
  return value.toLocaleString("en-US");
}

function formatUsd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 4,
    maximumFractionDigits: 6
  }).format(value);
}

export default App;
