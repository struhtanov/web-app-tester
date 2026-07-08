import fs from "node:fs/promises";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { chromium } from "playwright";
import type {
  ActionTraceEntry,
  BrowserConsoleEntry,
  ElementSnapshot,
  ExplorerRun,
  FailedRequestEntry,
  PageErrorEntry,
  PageObservation,
  VisitedScreen
} from "../types.ts";
import { RunStore } from "../runs/runStore.ts";
import { evaluateClickGuardrail } from "./guardrails.ts";
import {
  computerActionInput,
  computerActionType,
  computerScrollDelta,
  computerTraceMetadata,
  describeComputerAction,
  normalizeDragPath,
  normalizeKey,
  normalizeMouseButton,
  type ComputerAction
} from "./computerActions.ts";

interface BrowserControllerOptions {
  run: ExplorerRun;
  runStore: RunStore;
  publicBaseUrl: string;
}

interface ToolResult {
  ok: boolean;
  message?: string;
  data?: unknown;
  screenshotPath?: string;
}

export interface StepScreenshot {
  step: number;
  url: string;
  title: string;
  screenshotUrl: string;
  screenshotPath: string;
  capturedAt: string;
}

export const browserViewport = {
  width: 1440,
  height: 900
} as const;

export class BrowserController {
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  private readonly options: BrowserControllerOptions;
  private readonly initialOrigin: string;
  private screenCount = 0;
  private stepCount = 0;
  private observedConsoleCursor = 0;
  private observedPageErrorCursor = 0;
  private observedFailedRequestCursor = 0;

  constructor(options: BrowserControllerOptions) {
    this.options = options;
    this.initialOrigin = new URL(options.run.input.url).origin;
  }

  async start(): Promise<void> {
    process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
    this.browser = await chromium.launch({ headless: true });
    this.context = await this.browser.newContext({
      viewport: browserViewport,
      deviceScaleFactor: 1
    });
    this.page = await this.context.newPage();
    this.attachTelemetry(this.page);
    await this.page.goto(this.options.run.input.url, {
      waitUntil: "domcontentloaded",
      timeout: 30000
    });
    await this.settle();
  }

  async close(): Promise<void> {
    await this.context?.close().catch(() => undefined);
    await this.browser?.close().catch(() => undefined);
  }

  async observePage(): Promise<PageObservation> {
    const page = this.getPage();
    await this.settle();
    const title = await page.title().catch(() => "");
    const bodyText = await page.locator("body").innerText({ timeout: 3000 }).catch(() => "");
    const elements = await page.evaluate(() => {
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>(
          [
            "button",
            "a[href]",
            "input",
            "textarea",
            "select",
            "[role='button']",
            "[role='link']",
            "[role='menuitem']",
            "[role='tab']",
            "[aria-haspopup]",
            "[contenteditable='true']"
          ].join(",")
        )
      );

      return candidates.slice(0, 80).map((element, index) => {
        const elementId = `el_${index + 1}`;
        element.setAttribute("data-web-explorer-id", elementId);
        const ariaLabel = element.getAttribute("aria-label");
        const title = element.getAttribute("title");
        const value = element instanceof HTMLInputElement ? element.value || element.placeholder : "";
        const text = element.innerText || element.textContent || value || ariaLabel || title || "";
        const rect = element.getBoundingClientRect();

        return {
          elementId,
          tag: element.tagName.toLowerCase(),
          role: element.getAttribute("role"),
          name: text.replace(/\s+/g, " ").trim().slice(0, 160),
          href: element instanceof HTMLAnchorElement ? element.href : null,
          disabled:
            element.hasAttribute("disabled") ||
            element.getAttribute("aria-disabled") === "true" ||
            (element instanceof HTMLInputElement && element.disabled),
          visible:
            rect.width > 0 &&
            rect.height > 0 &&
            window.getComputedStyle(element).visibility !== "hidden" &&
            window.getComputedStyle(element).display !== "none"
        };
      });
    });

    const observation: PageObservation = {
      url: page.url(),
      title,
      bodyText: compactText(bodyText, 6000),
      elements: elements.filter((element: ElementSnapshot) => element.visible && !element.disabled),
      errorsSinceLastObservation: this.getErrorsSinceLastObservation()
    };

    this.options.runStore.appendEvent(this.options.run.runId, "observation", {
      url: observation.url,
      title: observation.title,
      elementCount: observation.elements.length
    });

    return observation;
  }

  async captureScreenshot(note: string): Promise<ToolResult> {
    if (this.options.run.report.visitedScreens.length >= this.options.run.input.maxScreens) {
      return {
        ok: false,
        message: `Screenshot limit reached (${this.options.run.input.maxScreens}).`
      };
    }

    const page = this.getPage();
    await this.settle();
    this.screenCount += 1;
    const screenId = `screen_${this.screenCount}`;
    const filename = `${screenId}.png`;
    const screenshotPath = path.join(this.options.run.outputDir, "screenshots", filename);
    await page.screenshot({ path: screenshotPath, fullPage: false });

    const screen: VisitedScreen = {
      screenId,
      url: page.url(),
      title: await page.title().catch(() => ""),
      screenshotUrl: this.screenshotUrl(filename),
      screenshotPath,
      capturedAt: new Date().toISOString(),
      note
    };

    this.options.run.report.visitedScreens.push(screen);
    this.options.runStore.appendEvent(this.options.run.runId, "screenshot", {
      screenId: screen.screenId,
      url: screen.url,
      title: screen.title,
      screenshotUrl: screen.screenshotUrl,
      note
    });

    return {
      ok: true,
      data: screen,
      screenshotPath
    };
  }

  async captureStepScreenshot(step: number): Promise<StepScreenshot> {
    const page = this.getPage();
    await this.settle();
    const filename = `step_${step}.png`;
    const screenshotPath = path.join(this.options.run.outputDir, "screenshots", filename);
    await page.screenshot({ path: screenshotPath, fullPage: false });

    const screenshot: StepScreenshot = {
      step,
      url: page.url(),
      title: await page.title().catch(() => ""),
      screenshotUrl: this.screenshotUrl(filename),
      screenshotPath,
      capturedAt: new Date().toISOString()
    };

    this.options.runStore.appendEvent(this.options.run.runId, "step_screenshot", {
      step: screenshot.step,
      url: screenshot.url,
      title: screenshot.title,
      screenshotUrl: screenshot.screenshotUrl
    });

    return screenshot;
  }

  recordVisitedScreenFromStep(screenshot: StepScreenshot, note: string): void {
    if (this.options.run.report.visitedScreens.length >= this.options.run.input.maxScreens) {
      return;
    }

    const screen: VisitedScreen = {
      screenId: `screen_${this.options.run.report.visitedScreens.length + 1}`,
      url: screenshot.url,
      title: screenshot.title,
      screenshotUrl: screenshot.screenshotUrl,
      screenshotPath: screenshot.screenshotPath,
      capturedAt: screenshot.capturedAt,
      note
    };

    this.options.run.report.visitedScreens.push(screen);
    this.options.runStore.appendEvent(this.options.run.runId, "screenshot", {
      screenId: screen.screenId,
      url: screen.url,
      title: screen.title,
      screenshotUrl: screen.screenshotUrl,
      note
    });
  }

  async click(elementId: string, reason: string): Promise<ToolResult> {
    const page = this.getPage();
    const target = page.locator(`[data-web-explorer-id="${cssEscape(elementId)}"]`).first();
    const targetSnapshot = await this.getElementSnapshot(elementId);
    const guardrail = evaluateClickGuardrail(targetSnapshot, this.initialOrigin);
    if (!guardrail.ok) {
      this.recordAction("click", targetSnapshot.name || elementId, "blocked", guardrail.message, reason);
      return guardrail;
    }

    try {
      await target.click({ timeout: 5000 });
      await this.settle();
      await this.recoverSameOrigin();
      this.recordAction("click", targetSnapshot.name || elementId, "ok", undefined, reason);
      return {
        ok: true,
        message: `Clicked ${targetSnapshot.name || elementId}.`,
        data: { url: page.url() }
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.recordAction("click", targetSnapshot.name || elementId, "failed", message, reason);
      return { ok: false, message };
    }
  }

  async type(elementId: string, text: string, reason: string): Promise<ToolResult> {
    const page = this.getPage();
    const target = page.locator(`[data-web-explorer-id="${cssEscape(elementId)}"]`).first();
    const targetSnapshot = await this.getElementSnapshot(elementId);

    try {
      await target.fill(text, { timeout: 5000 });
      this.recordAction("type", targetSnapshot.name || elementId, "ok", undefined, reason, text);
      return {
        ok: true,
        message: `Typed into ${targetSnapshot.name || elementId}.`
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.recordAction("type", targetSnapshot.name || elementId, "failed", message, reason, text);
      return { ok: false, message };
    }
  }

  async press(key: string, reason: string): Promise<ToolResult> {
    const page = this.getPage();
    try {
      await page.keyboard.press(key);
      await this.settle();
      await this.recoverSameOrigin();
      this.recordAction("press", key, "ok", undefined, reason);
      return {
        ok: true,
        message: `Pressed ${key}.`,
        data: { url: page.url() }
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.recordAction("press", key, "failed", message, reason);
      return { ok: false, message };
    }
  }

  async scroll(direction: "down" | "up", amount: "small" | "medium" | "large", reason: string): Promise<ToolResult> {
    const page = this.getPage();
    const pixels = amount === "small" ? 350 : amount === "medium" ? 750 : 1300;
    const signedPixels = direction === "down" ? pixels : -pixels;

    await page.mouse.wheel(0, signedPixels);
    await this.settle();
    this.recordAction("scroll", `${direction} ${amount}`, "ok", undefined, reason);
    return {
      ok: true,
      message: `Scrolled ${direction} by ${amount}.`,
      data: { url: page.url() }
    };
  }

  getAllErrors(): ToolResult {
    return {
      ok: true,
      data: {
        consoleErrors: this.options.run.report.consoleErrors,
        pageErrors: this.options.run.report.pageErrors,
        failedRequests: this.options.run.report.failedRequests
      }
    };
  }

  hasReachedStepLimit(): boolean {
    return this.options.run.report.actions.length >= this.options.run.input.maxSteps;
  }

  actionCount(): number {
    return this.options.run.report.actions.length;
  }

  attachStepScreenshotToActions(startIndex: number, screenshotUrl: string): void {
    for (const action of this.options.run.report.actions.slice(startIndex)) {
      action.stepScreenshotUrl ??= screenshotUrl;
    }
  }

  async readScreenshotBase64(screenshotPath: string): Promise<string> {
    return fs.readFile(screenshotPath, "base64");
  }

  async executeComputerAction(action: ComputerAction): Promise<ActionTraceEntry> {
    const page = this.getPage();
    const target = describeComputerAction(action);

    try {
      switch (action.type) {
        case "click": {
          if (action.button === "back") {
            await page.goBack({ waitUntil: "domcontentloaded", timeout: 5000 }).catch(() => undefined);
            break;
          }

          if (action.button === "forward") {
            await page.goForward({ waitUntil: "domcontentloaded", timeout: 5000 }).catch(() => undefined);
            break;
          }

          await this.withModifiers(action.keys, async () => {
            await page.mouse.click(action.x, action.y, { button: normalizeMouseButton(action.button) });
          });
          break;
        }
        case "double_click":
          await this.withModifiers(action.keys, async () => {
            await page.mouse.dblclick(action.x, action.y, { button: normalizeMouseButton(action.button) });
          });
          break;
        case "drag": {
          const path = normalizeDragPath(action.path);
          if (path.length < 2) {
            throw new Error("drag action requires at least two path points");
          }

          await this.withModifiers(action.keys, async () => {
            const [[startX, startY], ...rest] = path;
            await page.mouse.move(startX, startY);
            await page.mouse.down();
            for (const [x, y] of rest) {
              await page.mouse.move(x, y);
            }
            await page.mouse.up();
          });
          break;
        }
        case "keypress":
          for (const key of action.keys) {
            await page.keyboard.press(normalizeKey(key));
          }
          break;
        case "move":
          await this.withModifiers(action.keys, async () => {
            await page.mouse.move(action.x, action.y);
          });
          break;
        case "screenshot":
          break;
        case "scroll": {
          const { deltaX, deltaY } = computerScrollDelta(action);
          await this.withModifiers(action.keys, async () => {
            await page.mouse.move(action.x, action.y);
            await page.mouse.wheel(deltaX, deltaY);
          });
          break;
        }
        case "type":
          await page.keyboard.type(action.text);
          break;
        case "wait":
          await page.waitForTimeout(1000);
          break;
      }

      await this.settle();
      await this.recoverSameOrigin();
      return this.recordAction(
        computerActionType(action),
        target,
        "ok",
        undefined,
        undefined,
        computerActionInput(action),
        computerTraceMetadata(action)
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.recordAction(
        computerActionType(action),
        target,
        "failed",
        message,
        undefined,
        computerActionInput(action),
        computerTraceMetadata(action)
      );
    }
  }

  async screenshotInputMessage(screenshotPath: string, note: string): Promise<Record<string, unknown>> {
    const image = await fs.readFile(screenshotPath, "base64");
    return {
      role: "user",
      content: [
        {
          type: "input_text",
          text: `Screenshot captured for the current browser state: ${note}`
        },
        {
          type: "input_image",
          image_url: `data:image/png;base64,${image}`
        }
      ]
    };
  }

  private attachTelemetry(page: Page): void {
    page.on("console", (message) => {
      const type = message.type();
      if (type !== "error" && type !== "warning") {
        return;
      }

      const location = message.location();
      const entry: BrowserConsoleEntry = {
        level: type,
        message: message.text(),
        url: location.url,
        lineNumber: location.lineNumber,
        timestamp: new Date().toISOString()
      };

      this.options.run.report.consoleErrors.push(entry);
      this.options.runStore.appendEvent(this.options.run.runId, "error_detected", {
        source: "console",
        ...entry
      });
    });

    page.on("pageerror", (error) => {
      const entry: PageErrorEntry = {
        message: error.message,
        stack: error.stack,
        timestamp: new Date().toISOString()
      };

      this.options.run.report.pageErrors.push(entry);
      this.options.runStore.appendEvent(this.options.run.runId, "error_detected", {
        source: "page",
        ...entry
      });
    });

    page.on("requestfailed", (request) => {
      const entry: FailedRequestEntry = {
        url: request.url(),
        method: request.method(),
        resourceType: request.resourceType(),
        failureText: request.failure()?.errorText,
        timestamp: new Date().toISOString()
      };

      this.options.run.report.failedRequests.push(entry);
      this.options.runStore.appendEvent(this.options.run.runId, "error_detected", {
        source: "request",
        ...entry
      });
    });

    page.on("response", (response) => {
      const status = response.status();
      if (status < 400) {
        return;
      }

      const request = response.request();
      const entry: FailedRequestEntry = {
        url: response.url(),
        method: request.method(),
        resourceType: request.resourceType(),
        status,
        statusText: response.statusText(),
        timestamp: new Date().toISOString()
      };

      this.options.run.report.failedRequests.push(entry);
      this.options.runStore.appendEvent(this.options.run.runId, "error_detected", {
        source: "response",
        ...entry
      });
    });
  }

  private getErrorsSinceLastObservation() {
    const errors = {
      consoleErrors: this.options.run.report.consoleErrors.slice(this.observedConsoleCursor),
      pageErrors: this.options.run.report.pageErrors.slice(this.observedPageErrorCursor),
      failedRequests: this.options.run.report.failedRequests.slice(this.observedFailedRequestCursor)
    };

    this.observedConsoleCursor = this.options.run.report.consoleErrors.length;
    this.observedPageErrorCursor = this.options.run.report.pageErrors.length;
    this.observedFailedRequestCursor = this.options.run.report.failedRequests.length;

    return errors;
  }

  private async getElementSnapshot(elementId: string): Promise<ElementSnapshot> {
    const page = this.getPage();
    const snapshot = await page
      .locator(`[data-web-explorer-id="${cssEscape(elementId)}"]`)
      .first()
      .evaluate((element) => {
        const htmlElement = element as HTMLElement;
        return {
          elementId: htmlElement.getAttribute("data-web-explorer-id") ?? "",
          tag: htmlElement.tagName.toLowerCase(),
          role: htmlElement.getAttribute("role"),
          name: (htmlElement.innerText || htmlElement.textContent || htmlElement.getAttribute("aria-label") || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 160),
          href: htmlElement instanceof HTMLAnchorElement ? htmlElement.href : null,
          disabled:
            htmlElement.hasAttribute("disabled") ||
            htmlElement.getAttribute("aria-disabled") === "true" ||
            (htmlElement instanceof HTMLInputElement && htmlElement.disabled),
          visible: true
        };
      });

    return snapshot;
  }

  private async recoverSameOrigin(): Promise<void> {
    const page = this.getPage();
    const currentUrl = page.url();
    if (!currentUrl.startsWith("http")) {
      return;
    }

    const currentOrigin = new URL(currentUrl).origin;
    if (currentOrigin !== this.initialOrigin) {
      await page.goBack({ waitUntil: "domcontentloaded", timeout: 5000 }).catch(() => undefined);
      this.recordAction(
        "guardrail",
        currentUrl,
        "blocked",
        `Returned to same-origin app after navigation to ${currentOrigin}.`,
        "same-origin safe mode"
      );
    }
  }

  private recordAction(
    type: string,
    target: string | undefined,
    result: ActionTraceEntry["result"],
    message?: string,
    reason?: string,
    input?: string,
    metadata: Partial<ActionTraceEntry> = {}
  ): ActionTraceEntry {
    this.stepCount += 1;
    const action: ActionTraceEntry = {
      step: this.stepCount,
      type,
      target,
      input,
      result,
      message: message ?? reason,
      url: this.getPage().url(),
      timestamp: new Date().toISOString(),
      ...metadata
    };

    this.options.run.report.actions.push(action);
    this.options.runStore.appendEvent(this.options.run.runId, "action", action);
    return action;
  }

  private async withModifiers(keys: string[] | undefined, callback: () => Promise<void>): Promise<void> {
    const page = this.getPage();
    const pressedKeys: string[] = [];

    try {
      for (const key of keys ?? []) {
        const normalizedKey = normalizeKey(key);
        await page.keyboard.down(normalizedKey);
        pressedKeys.push(normalizedKey);
      }

      await callback();
    } finally {
      for (const key of pressedKeys.reverse()) {
        await page.keyboard.up(key).catch(() => undefined);
      }
    }
  }

  private async settle(): Promise<void> {
    const page = this.getPage();
    await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => undefined);
    await page.waitForLoadState("networkidle", { timeout: 2000 }).catch(() => undefined);
    await page.waitForTimeout(300);
  }

  private screenshotUrl(filename: string): string {
    const relative = `/runs/${this.options.run.runId}/screenshots/${filename}`;
    return this.options.publicBaseUrl ? `${this.options.publicBaseUrl}${relative}` : relative;
  }

  private getPage(): Page {
    if (!this.page) {
      throw new Error("Browser page has not been initialized");
    }
    return this.page;
  }
}

function compactText(text: string, maxLength: number): string {
  const compacted = text.replace(/\s+/g, " ").trim();
  if (compacted.length <= maxLength) {
    return compacted;
  }

  return `${compacted.slice(0, maxLength)}...`;
}

function cssEscape(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
