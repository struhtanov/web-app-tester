const form = document.querySelector("#run-form");
const startButton = document.querySelector("#start-button");
const statusEl = document.querySelector("#status");
const runIdEl = document.querySelector("#run-id");
const screenCountEl = document.querySelector("#screen-count");
const errorCountEl = document.querySelector("#error-count");
const timelineEl = document.querySelector("#timeline");
const errorsEl = document.querySelector("#errors");
const screenshotsEl = document.querySelector("#screenshots");
const reportLink = document.querySelector("#report-link");
const refreshRunsButton = document.querySelector("#refresh-runs");
const runsListEl = document.querySelector("#runs-list");
const timelineTemplate = document.querySelector("#timeline-item-template");
const screenshotTemplate = document.querySelector("#screenshot-template");
const runItemTemplate = document.querySelector("#run-item-template");

let eventSource;
let screenCount = 0;
let errorCount = 0;
let selectedRunId;

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  resetUi();

  const formData = new FormData(form);
  const payload = {
    url: String(formData.get("url") ?? "").trim(),
    description: String(formData.get("description") ?? "").trim() || undefined,
    maxSteps: Number(formData.get("maxSteps") ?? 20),
    maxScreens: Number(formData.get("maxScreens") ?? 8)
  };

  startButton.disabled = true;
  statusEl.textContent = "Creating run";

  try {
    const response = await fetch("/runs", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const details = await response.json().catch(() => ({}));
      throw new Error(details.error ?? `Request failed with HTTP ${response.status}`);
    }

    const { runId } = await response.json();
    selectedRunId = runId;
    runIdEl.textContent = runId;
    reportLink.href = `/runs/${runId}/report`;
    reportLink.hidden = false;
    await loadRuns();
    openEventStream(runId);
  } catch (error) {
    statusEl.textContent = "Failed";
    addError(error instanceof Error ? error.message : String(error));
    startButton.disabled = false;
  }
});

refreshRunsButton.addEventListener("click", () => {
  void loadRuns();
});

void loadRuns();

function openEventStream(runId) {
  eventSource?.close();
  eventSource = new EventSource(`/runs/${runId}/events`);
  statusEl.textContent = "Running";

  const eventNames = [
    "run_queued",
    "run_started",
    "observation",
    "screenshot",
    "action",
    "error_detected",
    "run_finished",
    "run_failed"
  ];

  for (const eventName of eventNames) {
    eventSource.addEventListener(eventName, (message) => {
      const data = parseEventData(message.data);
      handleRunEvent(eventName, data);
    });
  }

  eventSource.onerror = () => {
    if (statusEl.textContent !== "Completed" && statusEl.textContent !== "Failed") {
      statusEl.textContent = "Disconnected";
      startButton.disabled = false;
    }
  };
}

function handleRunEvent(eventName, data) {
  addTimelineItem(eventName, summarizeEvent(eventName, data));

  if (eventName === "screenshot") {
    addScreenshot(data);
  }

  if (eventName === "error_detected") {
    addError(`${data.source ?? "browser"}: ${data.message ?? data.url ?? "Unknown error"}`);
  }

  if (eventName === "run_finished") {
    statusEl.textContent = "Completed";
    startButton.disabled = false;
    eventSource?.close();
    void loadRuns();
  }

  if (eventName === "run_failed") {
    statusEl.textContent = "Failed";
    addError(data.message ?? "Run failed");
    startButton.disabled = false;
    eventSource?.close();
    void loadRuns();
  }
}

function addTimelineItem(eventName, detail) {
  const item = timelineTemplate.content.firstElementChild.cloneNode(true);
  item.querySelector(".event-name").textContent = eventName.replaceAll("_", " ");
  item.querySelector(".event-detail").textContent = detail;
  timelineEl.prepend(item);
}

function addScreenshot(data) {
  screenCount += 1;
  screenCountEl.textContent = String(screenCount);
  screenshotsEl.classList.remove("empty");
  screenshotsEl.querySelector("p")?.remove();

  const card = screenshotTemplate.content.firstElementChild.cloneNode(true);
  const image = card.querySelector("img");
  image.src = data.screenshotUrl;
  image.alt = data.title ? `Screenshot of ${data.title}` : "Captured app screen";
  card.querySelector("strong").textContent = data.title || data.screenId || "Screen";
  card.querySelector("p").textContent = data.note || data.url || "";
  screenshotsEl.prepend(card);
}

function addError(message) {
  errorCount += 1;
  errorCountEl.textContent = String(errorCount);
  const item = document.createElement("li");
  item.textContent = message;
  errorsEl.prepend(item);
}

function summarizeEvent(eventName, data) {
  switch (eventName) {
    case "run_started":
      return `Opened ${data.url}`;
    case "observation":
      return `${data.title || data.url} with ${data.elementCount ?? 0} candidate elements`;
    case "screenshot":
      return `${data.title || data.screenId} at ${data.url}`;
    case "action":
      return `${data.type} ${data.target ?? ""} ${data.result ? `(${data.result})` : ""}`.trim();
    case "error_detected":
      return data.message || data.url || "Browser error detected";
    case "run_finished":
      return `Report ready at ${data.reportUrl}`;
    case "run_failed":
      return data.message || "Run failed";
    default:
      return JSON.stringify(data);
  }
}

function parseEventData(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

function resetUi() {
  eventSource?.close();
  selectedRunId = undefined;
  screenCount = 0;
  errorCount = 0;
  statusEl.textContent = "Idle";
  runIdEl.textContent = "None";
  screenCountEl.textContent = "0";
  errorCountEl.textContent = "0";
  timelineEl.replaceChildren();
  errorsEl.replaceChildren();
  screenshotsEl.replaceChildren();
  screenshotsEl.classList.add("empty");
  const empty = document.createElement("p");
  empty.textContent = "No screenshots yet.";
  screenshotsEl.append(empty);
  reportLink.hidden = true;
  reportLink.removeAttribute("href");
}

async function loadRuns() {
  const response = await fetch("/runs");
  if (!response.ok) {
    return;
  }

  const { runs } = await response.json();
  renderRuns(Array.isArray(runs) ? runs : []);
}

function renderRuns(runs) {
  runsListEl.replaceChildren();

  if (runs.length === 0) {
    const item = document.createElement("li");
    item.className = "event-detail";
    item.textContent = "No runs yet.";
    runsListEl.append(item);
    return;
  }

  for (const run of runs) {
    const item = runItemTemplate.content.firstElementChild.cloneNode(true);
    const button = item.querySelector("button");
    button.classList.toggle("active", run.runId === selectedRunId);
    button.querySelector("strong").textContent = run.url;
    button.querySelector("span").textContent = `${run.status} · ${run.screenCount} screens · ${run.errorCount} errors`;
    button.addEventListener("click", () => {
      void selectRun(run.runId);
    });
    runsListEl.append(item);
  }
}

async function selectRun(runId) {
  selectedRunId = runId;
  eventSource?.close();
  clearRunView();
  runIdEl.textContent = runId;
  reportLink.href = `/runs/${runId}/report`;
  reportLink.hidden = false;
  await loadRuns();

  const reportResponse = await fetch(`/runs/${runId}/report`);
  if (reportResponse.ok) {
    const report = await reportResponse.json();
    renderReport(report);
    if (report.status === "queued" || report.status === "running") {
      openEventStream(runId);
    }
  }
}

function renderReport(report) {
  statusEl.textContent = capitalize(report.status ?? "unknown");
  screenCount = 0;
  errorCount = 0;
  screenCountEl.textContent = "0";
  errorCountEl.textContent = "0";

  for (const screen of report.visitedScreens ?? []) {
    addScreenshot(screen);
  }

  for (const action of [...(report.actions ?? [])].reverse()) {
    addTimelineItem("action", summarizeEvent("action", action));
  }

  for (const error of report.consoleErrors ?? []) {
    addError(`console: ${error.message}`);
  }
  for (const error of report.pageErrors ?? []) {
    addError(`page: ${error.message}`);
  }
  for (const error of report.failedRequests ?? []) {
    addError(`request: ${error.status ?? error.failureText ?? ""} ${error.url}`.trim());
  }
}

function clearRunView() {
  screenCount = 0;
  errorCount = 0;
  statusEl.textContent = "Loading";
  screenCountEl.textContent = "0";
  errorCountEl.textContent = "0";
  timelineEl.replaceChildren();
  errorsEl.replaceChildren();
  screenshotsEl.replaceChildren();
  screenshotsEl.classList.add("empty");
  const empty = document.createElement("p");
  empty.textContent = "No screenshots yet.";
  screenshotsEl.append(empty);
}

function capitalize(value) {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}
