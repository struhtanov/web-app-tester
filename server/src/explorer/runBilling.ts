import type { RunBilling, RunPricing, RunTokenUsage } from "../types.ts";

interface UsageLike {
  input_tokens?: unknown;
  output_tokens?: unknown;
  total_tokens?: unknown;
  input_tokens_details?: {
    cached_tokens?: unknown;
  };
  output_tokens_details?: {
    reasoning_tokens?: unknown;
  };
}

interface ResponseLike {
  usage?: UsageLike;
}

interface ModelPricing {
  inputPer1MUsd: number;
  cachedInputPer1MUsd: number;
  outputPer1MUsd: number;
}

const pricingCacheTtlMs = 6 * 60 * 60 * 1000;
const pricingFetchTimeoutMs = 7000;
const modelPageCache = new Map<string, { pricing: ModelPricing; fetchedAtMs: number; sourceUrl: string }>();

export class UsageAccumulator {
  private inputTokens = 0;
  private cachedInputTokens = 0;
  private outputTokens = 0;
  private totalTokens = 0;
  private reasoningOutputTokens = 0;
  private responseCount = 0;
  private readonly model: string;

  constructor(model: string) {
    this.model = model;
  }

  addResponse(response: unknown): void {
    const usage = (response as ResponseLike)?.usage;
    if (!usage || typeof usage !== "object") {
      return;
    }

    this.responseCount += 1;
    this.inputTokens += numberOrZero(usage.input_tokens);
    this.outputTokens += numberOrZero(usage.output_tokens);
    this.totalTokens += numberOrZero(usage.total_tokens);
    this.cachedInputTokens += numberOrZero(usage.input_tokens_details?.cached_tokens);
    this.reasoningOutputTokens += numberOrZero(usage.output_tokens_details?.reasoning_tokens);
  }

  summary(): RunTokenUsage {
    const uncachedInputTokens = Math.max(0, this.inputTokens - this.cachedInputTokens);
    const derivedTotal = this.inputTokens + this.outputTokens;
    const totalTokens = this.totalTokens > 0 ? this.totalTokens : derivedTotal;

    return {
      model: this.model,
      responseCount: this.responseCount,
      inputTokens: this.inputTokens,
      cachedInputTokens: this.cachedInputTokens,
      uncachedInputTokens,
      outputTokens: this.outputTokens,
      reasoningOutputTokens: this.reasoningOutputTokens,
      totalTokens
    };
  }
}

export async function buildRunBilling(model: string, usage: RunTokenUsage): Promise<RunBilling | undefined> {
  if (!hasTokenUsage(usage)) {
    return undefined;
  }

  try {
    const pricingResult = await fetchPricingForModel(model);
    if (!pricingResult) {
      return {
        usage,
        note: "Could not fetch live pricing for this model."
      };
    }

    const pricing: RunPricing = {
      sourceUrl: pricingResult.sourceUrl,
      fetchedAt: new Date(pricingResult.fetchedAtMs).toISOString(),
      inputPer1MUsd: pricingResult.pricing.inputPer1MUsd,
      cachedInputPer1MUsd: pricingResult.pricing.cachedInputPer1MUsd,
      outputPer1MUsd: pricingResult.pricing.outputPer1MUsd,
      currency: "USD"
    };

    const inputUsd = usdFromPerMillion(usage.uncachedInputTokens, pricing.inputPer1MUsd);
    const cachedInputUsd = usdFromPerMillion(usage.cachedInputTokens, pricing.cachedInputPer1MUsd);
    const outputUsd = usdFromPerMillion(usage.outputTokens, pricing.outputPer1MUsd);
    const totalUsd = inputUsd + cachedInputUsd + outputUsd;

    return {
      usage,
      pricing,
      estimatedCost: {
        inputUsd,
        cachedInputUsd,
        outputUsd,
        totalUsd,
        currency: "USD"
      }
    };
  } catch {
    return {
      usage,
      note: "Could not fetch live pricing for this run."
    };
  }
}

function hasTokenUsage(usage: RunTokenUsage): boolean {
  return usage.inputTokens > 0 || usage.outputTokens > 0 || usage.totalTokens > 0;
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function usdFromPerMillion(tokens: number, usdPer1M: number): number {
  return (tokens / 1_000_000) * usdPer1M;
}

async function fetchPricingForModel(model: string): Promise<{ pricing: ModelPricing; fetchedAtMs: number; sourceUrl: string } | undefined> {
  const candidates = modelCandidates(model);

  for (const candidate of candidates) {
    const cached = modelPageCache.get(candidate);
    if (cached && Date.now() - cached.fetchedAtMs < pricingCacheTtlMs) {
      return cached;
    }
  }

  for (const candidate of candidates) {
    const sourceUrl = `https://developers.openai.com/api/docs/models/${candidate}`;
    const response = await fetchWithTimeout(sourceUrl, pricingFetchTimeoutMs, {
      headers: {
        "user-agent": "web-app-explorer/1.0"
      }
    });
    if (!response.ok) {
      continue;
    }

    const html = await response.text();
    const pricing = parsePricingFromModelHtml(html);
    if (!pricing) {
      continue;
    }

    const record = {
      pricing,
      fetchedAtMs: Date.now(),
      sourceUrl
    };
    modelPageCache.set(candidate, record);
    return record;
  }

  return undefined;
}

function modelCandidates(model: string): string[] {
  const normalized = model.trim().toLowerCase();
  const candidates = new Set<string>();
  const add = (value: string | undefined) => {
    if (value) {
      candidates.add(value);
    }
  };

  add(normalized);
  add(normalized.replace(/-\d{4}-\d{2}-\d{2}$/, ""));
  add(normalized.replace(/-latest$/, ""));
  add(normalized.replace(/-preview$/, ""));

  if (normalized.startsWith("gpt-5-chat")) {
    add("gpt-5");
  }
  if (normalized.startsWith("gpt-5.5")) {
    add("gpt-5.5");
  }
  if (normalized.startsWith("gpt-5.4")) {
    add("gpt-5.4");
  }
  if (normalized.startsWith("gpt-5")) {
    add("gpt-5");
  }

  return [...candidates];
}

function parsePricingFromModelHtml(html: string): ModelPricing | undefined {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();

  const pricingMatch = text.match(
    /Pricing[\s\S]{0,900}?Input\s*\$([0-9]+(?:\.[0-9]+)?)\s*[\s\S]{0,300}?Cached input\s*(?:\$([0-9]+(?:\.[0-9]+)?)|-)\s*[\s\S]{0,300}?Output\s*\$([0-9]+(?:\.[0-9]+)?)/i
  );

  if (!pricingMatch) {
    return undefined;
  }

  const inputPer1MUsd = Number.parseFloat(pricingMatch[1] ?? "");
  const cachedInputPer1MUsd = pricingMatch[2] ? Number.parseFloat(pricingMatch[2]) : inputPer1MUsd;
  const outputPer1MUsd = Number.parseFloat(pricingMatch[3] ?? "");

  if (!Number.isFinite(inputPer1MUsd) || !Number.isFinite(cachedInputPer1MUsd) || !Number.isFinite(outputPer1MUsd)) {
    return undefined;
  }

  return {
    inputPer1MUsd,
    cachedInputPer1MUsd,
    outputPer1MUsd
  };
}

async function fetchWithTimeout(url: string, timeoutMs: number, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
}
