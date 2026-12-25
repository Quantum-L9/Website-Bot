// L9_META: layer=service, role=llm_adapter, status=active, version=5.1.0
//
// The single Website-Bot LLM boundary (ADR-0020). Every text, reasoning and vision
// operation crosses this adapter to the DeepSeek Chat Completions API. There is no
// router, no provider fallback, no automatic retry and no automatic model escalation.
// Image generation is NOT here: it stays isolated in services/images/GeminiImageGenerator.ts.

import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { stripTrailingSlashes } from "../lib/text-trim.mjs";
import { BuildError } from "../pipeline/BuildError.js";
import {
  LlmConfigError,
  type LlmModelConfig,
  loadLlmModelConfig,
  loadShippedLlmModelConfig,
  type ModelPricing,
  type ResolvedProfile,
  resolveProfile,
} from "./llm-config.js";
import { hydrateWebsiteContext } from "./memory.js";

const logger = createModuleLogger("service:llm");

// ─────────────────────────────────────────────────────────────────────────────
// Capability vocabulary (ADR-0003). Stages declare WHAT they need, never a provider
// or a model. String values are unchanged from the retired router so memory
// hydration keys and recorded task types stay stable.
// ─────────────────────────────────────────────────────────────────────────────

export const TaskType = {
  CLASSIFICATION: "classification",
  EXTRACTION: "extraction",
  SCORING: "scoring",
  CONTENT_GENERATION: "content_generation",
  STRATEGIC_REASONING: "strategic_reasoning",
  CODE_GENERATION: "code_generation",
  COMPETITOR_RESEARCH: "competitor_research",
  CITATION_CHECK: "citation_check",
  FACT_VERIFICATION: "fact_verification",
  MARKET_RESEARCH: "market_research",
  LINK_PROSPECTING: "link_prospecting",
  VISUAL_QA: "visual_qa",
  SCREENSHOT_ANALYSIS: "screenshot_analysis",
  LAYOUT_VALIDATION: "layout_validation",
} as const;
export type TaskType = (typeof TaskType)[keyof typeof TaskType];

export const TaskComplexity = {
  TRIVIAL: "trivial",
  LOW: "low",
  MEDIUM: "medium",
  HIGH: "high",
  CRITICAL: "critical",
} as const;
export type TaskComplexity = (typeof TaskComplexity)[keyof typeof TaskComplexity];

export interface TaskDescriptor {
  type: TaskType;
  complexity: TaskComplexity;
  expectedOutputTokens?: number;
  requiresReasoning?: boolean;
  requiresSearch?: boolean;
  clientId?: string;
  description?: string;
  /** Stage the usage is attributed to (spend ledger); strategize defaults to competitive-intelligence. */
  stage?: string;
}

/**
 * Task types that were search-grounded (Perplexity) under the retired router. DeepSeek
 * text generation is not evidence retrieval, so these fail closed instead of producing
 * unsupported claims (no web-search subsystem is authorized in this adapter).
 */
const SEARCH_GROUNDED_TASKS: ReadonlySet<TaskType> = new Set([
  TaskType.COMPETITOR_RESEARCH,
  TaskType.CITATION_CHECK,
  TaskType.FACT_VERIFICATION,
  TaskType.MARKET_RESEARCH,
  TaskType.LINK_PROSPECTING,
]);

/**
 * Task profiles: every task type the adapter serves. A caller names a profile through
 * its TaskType; the model and request parameters for that profile are configuration
 * (llm-config.ts, llm-profiles.json), never code.
 */
export const TASK_PROFILES: readonly TaskType[] = Object.values(TaskType).filter(
  (type) => !SEARCH_GROUNDED_TASKS.has(type),
);

// ─────────────────────────────────────────────────────────────────────────────
// DeepSeek provider contract. Request shape verified 2026-11-06 against
// https://api-docs.deepseek.com/api/create-chat-completion. Model ids and the verified
// peak pricing table (USD per 1M tokens) are configuration: see llm-profiles.json.
// ─────────────────────────────────────────────────────────────────────────────

export type { ModelPricing } from "./llm-config.js";

const SHIPPED_CONFIG: LlmModelConfig = loadShippedLlmModelConfig(TASK_PROFILES);

export const DEEPSEEK_PROVIDER = "deepseek";
export const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com";
/** Shipped default text model (from configuration). */
export const DEEPSEEK_DEFAULT_MODEL = SHIPPED_CONFIG.defaults.model;
/** Shipped default model for calls that carry images (from configuration). */
export const DEEPSEEK_DEFAULT_VISION_MODEL = SHIPPED_CONFIG.defaults.vision_model;
/** Shipped verified peak pricing (from configuration). Peak rates are an upper bound. */
export const DEEPSEEK_PEAK_PRICING: Readonly<Record<string, ModelPricing>> = SHIPPED_CONFIG.pricing;

/** DeepSeek's documented upper bound on tokens per input image (guides/vision). */
const IMAGE_TOKEN_UPPER_BOUND = 1024;

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

// DeepSeek vision accepts base64 data URLs (JPEG, PNG, GIF, WebP). Local screenshots
// are read and encoded.
function imageToDataUri(path: string): string {
  const mime = IMAGE_MIME[extname(path).toLowerCase()] ?? "image/png";
  return `data:${mime};base64,${readFileSync(path).toString("base64")}`;
}

export interface UsageRecord {
  stage: string;
  taskType: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** The most a call may have cost whose bill the provider never reported (timed out, cut off). */
  unreportedUsd?: number;
  requestId?: string;
  status: "success" | "failure";
  recordedAt: string;
}

export interface WebsiteFactoryLLM {
  generateContent(prompt: string, context?: string): Promise<string>;
  designReasoning(prompt: string): Promise<string>;
  generateSchema(prompt: string): Promise<string>;
  validateLayout(imagePaths: string[], context: string): Promise<string>;
  /** Dispatch with an explicit capability descriptor (REDESIGN_IMPROVE ops). */
  strategize(
    task: TaskDescriptor,
    systemPrompt: string,
    userPrompt: string,
    images?: string[],
  ): Promise<string>;
  recordUsage(
    stage: string,
    taskType: string,
    inputTokens: number,
    outputTokens: number,
    costUsd: number,
    model: string,
  ): void;
  flushUsage(): UsageRecord[];
}

/** The HTTP transport the adapter depends on — the injectable test seam. */
export type LlmTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface WebsiteFactoryLLMOptions {
  /** Environment source (defaults to process.env). */
  env?: NodeJS.ProcessEnv;
  /** HTTP transport seam for deterministic unit tests. Defaults to global fetch. */
  transport?: LlmTransport;
  /** Told, just before a request is sent, the most it may cost. */
  onDispatch?: (reservedUsd: number) => void;
}

interface ResolvedConfig {
  apiKey: string;
  endpoint: string;
  /** Every task profile resolved to its model, vision model and parameters. */
  profiles: ReadonlyMap<string, ResolvedProfile>;
  timeoutMs: number;
  maxRequests: number;
  budgetUsd: number;
  maxInputTokens: number;
  reasoningTokenAllowance: number;
}

interface DeepSeekUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
}

interface DeepSeekCompletion {
  id?: string;
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: { content?: string | null };
  }>;
  usage?: DeepSeekUsage;
}

type UserContent =
  | string
  | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;

interface DispatchSpec {
  task: TaskDescriptor;
  stage: string;
  usageTaskType: string;
  systemPrompt: string;
  userPrompt: string;
  images?: string[];
  json?: boolean;
}

function fail(message: string): never {
  throw new BuildError("LLM_CALL_FAILED", message);
}

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/** Cost at verified peak rates — an upper bound on what DeepSeek bills for the call. */
export function deepseekCostUsd(pricing: ModelPricing, usage: DeepSeekUsage): number {
  const prompt = nonNegativeInt(usage.prompt_tokens);
  const hit = nonNegativeInt(usage.prompt_cache_hit_tokens);
  const reportedMiss = nonNegativeInt(usage.prompt_cache_miss_tokens);
  // Without a hit/miss split every prompt token is priced as a (dearer) cache miss.
  const miss = hit + reportedMiss === prompt ? reportedMiss : prompt - Math.min(hit, prompt);
  const cachedHit = prompt - miss;
  const output = nonNegativeInt(usage.completion_tokens);
  return (
    (cachedHit * pricing.cacheHitPerMTok +
      miss * pricing.cacheMissPerMTok +
      output * pricing.outputPerMTok) /
    1_000_000
  );
}

export function createWebsiteFactoryLLM(
  clientId: string,
  options: WebsiteFactoryLLMOptions = {},
): WebsiteFactoryLLM {
  const env = options.env ?? process.env;
  const transport: LlmTransport = options.transport ?? ((url, init) => fetch(url, init));

  function required(name: string): string {
    const value = env[name]?.trim();
    if (!value) fail(`Missing required LLM configuration: ${name}`);
    return value;
  }
  function positiveNumber(name: string, fallback: number): number {
    const raw = env[name];
    if (raw === undefined || raw.trim() === "") return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) fail(`${name} must be a positive number`);
    return value;
  }
  function positiveInt(name: string, fallback: number): number {
    const value = positiveNumber(name, fallback);
    if (!Number.isInteger(value)) fail(`${name} must be a positive integer`);
    return value;
  }

  // Lazy resolution: plan/dry-run never calls the LLM, so credential-free plan mode must
  // not fail here. Configuration (and the credential) is read only on the first real call.
  let config: ResolvedConfig | undefined;
  function getConfig(): ResolvedConfig {
    if (config) return config;
    // Every profile is resolved up front, so a model with no configured pricing fails
    // before any request is sent, whichever profile names it.
    const profiles = new Map<string, ResolvedProfile>();
    try {
      const effective = loadLlmModelConfig({
        env,
        profileNames: TASK_PROFILES,
        shipped: SHIPPED_CONFIG,
      });
      for (const name of TASK_PROFILES) profiles.set(name, resolveProfile(effective, name));
    } catch (error) {
      if (error instanceof LlmConfigError) fail(error.message);
      throw error;
    }
    const baseUrl = stripTrailingSlashes(
      env.DEEPSEEK_BASE_URL?.trim() || DEEPSEEK_DEFAULT_BASE_URL,
    );
    if (!baseUrl.startsWith("https://")) fail("DEEPSEEK_BASE_URL must be an https:// URL");
    const resolved: ResolvedConfig = {
      profiles,
      endpoint: `${baseUrl}/chat/completions`,
      timeoutMs: positiveInt("LLM_PROVIDER_TIMEOUT_MS", 60_000),
      maxRequests: positiveInt("LLM_MAX_REQUESTS_PER_BUILD", 200),
      budgetUsd: positiveNumber("LLM_BUILD_BUDGET_USD", 10),
      maxInputTokens: positiveInt("LLM_MAX_INPUT_TOKENS", 400_000),
      reasoningTokenAllowance: positiveInt("DEEPSEEK_REASONING_TOKEN_ALLOWANCE", 8_192),
      apiKey: required("DEEPSEEK_API_KEY"),
    };
    config = resolved;
    logger.info(
      {
        clientId,
        provider: DEEPSEEK_PROVIDER,
        model: profiles.get(TaskType.CONTENT_GENERATION)?.model,
        budgetUsd: resolved.budgetUsd,
      },
      "LLM service initialized (direct DeepSeek)",
    );
    return resolved;
  }

  // Build allowance for this adapter instance (one instance per build). Every dispatch
  // reserves its worst-case cost first; a dispatch whose reservation does not fit is
  // never sent. Process-local: not durable across workers or restarts.
  let requestsDispatched = 0;
  let committedUsd = 0;
  let reservedUsd = 0;

  const usageBuffer: UsageRecord[] = [];
  const pushUsage = (record: Omit<UsageRecord, "recordedAt">) => {
    usageBuffer.push({ ...record, recordedAt: new Date().toISOString() });
  };

  async function dispatch(spec: DispatchSpec): Promise<string> {
    const { task, stage } = spec;
    if (task.requiresSearch === true || SEARCH_GROUNDED_TASKS.has(task.type)) {
      fail(
        `Search-grounded task ${task.type} for ${stage} is unsupported: no authorized retrieval capability backs this adapter`,
      );
    }
    const cfg = getConfig();
    const profile = cfg.profiles.get(task.type);
    if (!profile) fail(`No task profile configured for ${task.type} (${stage})`);
    const images = spec.images ?? [];
    // Calls with images use the profile's vision model; every other call uses its text
    // model. The choice is fixed by configuration: no fallback, no escalation.
    const { model, pricing } =
      images.length > 0
        ? { model: profile.visionModel, pricing: profile.visionPricing }
        : { model: profile.model, pricing: profile.pricing };
    if (images.length > 0 && !pricing.vision)
      fail(`Model ${model} does not support image input (${stage})`);

    const memoryContext = await hydrateWebsiteContext(
      clientId,
      task.type,
      task.description ?? spec.usageTaskType,
      [stage, spec.usageTaskType],
    );
    const systemContent = `${spec.systemPrompt}${memoryContext}`;
    const thinking = task.requiresReasoning === true && images.length === 0;
    // A profile's own output cap (llm-profiles.json) replaces the call's figure.
    const expectedOutput = Math.max(
      1,
      Math.floor(profile.maxOutputTokens ?? task.expectedOutputTokens ?? 2_000),
    );
    const maxTokens = thinking ? expectedOutput + cfg.reasoningTokenAllowance : expectedOutput;

    // Upper bound on input tokens: one token never spans less than one UTF-8 byte of text.
    const inputBound =
      Buffer.byteLength(systemContent, "utf8") +
      Buffer.byteLength(spec.userPrompt, "utf8") +
      images.length * IMAGE_TOKEN_UPPER_BOUND;
    if (inputBound > cfg.maxInputTokens)
      fail(
        `Input for ${stage} exceeds LLM_MAX_INPUT_TOKENS (${inputBound} > ${cfg.maxInputTokens}); not dispatched`,
      );
    if (requestsDispatched >= cfg.maxRequests)
      fail(
        `Budget exhausted for ${stage}: LLM_MAX_REQUESTS_PER_BUILD (${cfg.maxRequests}) reached; not dispatched`,
      );
    const reservation =
      (inputBound * pricing.cacheMissPerMTok + maxTokens * pricing.outputPerMTok) / 1_000_000;
    const remaining = cfg.budgetUsd - committedUsd - reservedUsd;
    if (reservation > remaining + 1e-12)
      fail(
        `Budget exhausted for ${stage}: reservation $${reservation.toFixed(6)} exceeds remaining $${Math.max(0, remaining).toFixed(6)} of LLM_BUILD_BUDGET_USD; not dispatched`,
      );

    const userContent: UserContent =
      images.length === 0
        ? spec.userPrompt
        : [
            { type: "text", text: spec.userPrompt },
            ...images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
          ];
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: "system", content: systemContent },
        { role: "user", content: userContent },
      ],
      thinking: { type: thinking ? "enabled" : "disabled" },
      max_tokens: maxTokens,
      stream: false,
    };
    const parameters = profile.parameters;
    if (thinking) body.reasoning_effort = parameters.reasoning_effort ?? "low";
    else {
      // DeepSeek ignores sampling parameters in thinking mode, so they are sent only here.
      if (parameters.temperature !== undefined) body.temperature = parameters.temperature;
      if (parameters.top_p !== undefined) body.top_p = parameters.top_p;
    }
    if (spec.json) body.response_format = { type: "json_object" };

    requestsDispatched += 1;
    reservedUsd += reservation;
    options.onDispatch?.(reservation);
    const started = Date.now();
    // Any failure after dispatch without provider-reported usage has unverified billing:
    // its full reservation is committed against the allowance (never under-counted).
    const failUnreported = (message: string, refused = false): never => {
      reservedUsd -= reservation;
      committedUsd += reservation;
      pushUsage({
        stage,
        taskType: spec.usageTaskType,
        provider: DEEPSEEK_PROVIDER,
        model,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        // A request the provider refused was not run, so there is nothing it could have billed.
        ...(refused ? {} : { unreportedUsd: reservation }),
        status: "failure",
      });
      return fail(message);
    };
    let response: Response;
    try {
      response = await transport(cfg.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (error) {
      return failUnreported(
        `LLM provider unavailable for ${stage}: DeepSeek request failed (${error instanceof Error ? error.name : "error"})`,
      );
    }
    if (!response.ok) {
      let detail = "";
      try {
        const payload = (await response.json()) as { error?: { message?: unknown } };
        if (typeof payload?.error?.message === "string")
          detail = `: ${payload.error.message.slice(0, 200)}`;
      } catch {
        /* non-JSON error body: the status alone is reported */
      }
      return failUnreported(
        `LLM provider unavailable for ${stage}: DeepSeek HTTP ${response.status}${detail}`,
        response.status >= 400 && response.status < 500,
      );
    }
    let completion: DeepSeekCompletion;
    try {
      completion = (await response.json()) as DeepSeekCompletion;
    } catch {
      return failUnreported(`DeepSeek returned a non-JSON response for ${stage}`);
    }
    if (!completion?.usage)
      return failUnreported(`DeepSeek response for ${stage} carried no usage`);

    const usage = completion.usage;
    const costUsd = deepseekCostUsd(pricing, usage);
    reservedUsd -= reservation;
    committedUsd += costUsd;
    const choice = completion.choices?.[0];
    const content = choice?.message?.content;
    const finishReason = choice?.finish_reason ?? "missing";
    const servedModel = completion.model ?? model;
    const accepted =
      finishReason === "stop" && typeof content === "string" && content.trim() !== "";
    pushUsage({
      stage,
      taskType: spec.usageTaskType,
      provider: DEEPSEEK_PROVIDER,
      model: servedModel,
      inputTokens: nonNegativeInt(usage.prompt_tokens),
      outputTokens: nonNegativeInt(usage.completion_tokens),
      costUsd,
      requestId: completion.id,
      status: accepted ? "success" : "failure",
    });
    // Operational metadata only — never prompts, generated content, reasoning, or keys.
    logger.info(
      {
        clientId,
        stage,
        provider: DEEPSEEK_PROVIDER,
        model: servedModel,
        inputTokens: nonNegativeInt(usage.prompt_tokens),
        outputTokens: nonNegativeInt(usage.completion_tokens),
        costUsd,
        latencyMs: Date.now() - started,
        requestId: completion.id,
        finishReason,
      },
      "LLM task completed",
    );
    if (finishReason !== "stop")
      // The context lets a caller name a truncation exactly (output used vs cap).
      throw new BuildError(
        "LLM_CALL_FAILED",
        `DeepSeek response for ${stage} rejected: finish_reason=${finishReason}`,
        false,
        {
          finish_reason: finishReason,
          output_tokens: nonNegativeInt(usage.completion_tokens),
          max_tokens: maxTokens,
        },
      );
    if (typeof content !== "string" || content.trim() === "")
      fail(`DeepSeek response for ${stage} rejected: empty content`);
    return content;
  }

  return {
    async generateContent(prompt) {
      return dispatch({
        task: {
          clientId,
          type: TaskType.CONTENT_GENERATION,
          complexity: TaskComplexity.MEDIUM,
          expectedOutputTokens: 3000,
          description: "[content-generation] page_copy",
        },
        systemPrompt:
          "You are an expert conversion copywriter for local service businesses. Write compliance-literate, SEO-optimized copy. Be direct. Never make guarantee claims.",
        userPrompt: prompt,
        stage: "content-generation",
        usageTaskType: "page_copy",
      });
    },
    async designReasoning(prompt) {
      return dispatch({
        task: {
          clientId,
          type: TaskType.STRATEGIC_REASONING,
          complexity: TaskComplexity.HIGH,
          requiresReasoning: true,
          expectedOutputTokens: 1000,
          description: "[design-intelligence] design_tokens",
        },
        systemPrompt:
          "You are a senior brand designer. Output ONLY valid JSON. No prose, no markdown fences. Keys: primary, secondary, accent, font_heading, font_body.",
        userPrompt: prompt,
        stage: "design-intelligence",
        usageTaskType: "design_tokens",
        json: true,
      });
    },
    async generateSchema(prompt) {
      return dispatch({
        task: {
          clientId,
          type: TaskType.CODE_GENERATION,
          complexity: TaskComplexity.LOW,
          expectedOutputTokens: 1500,
          description: "[schema-generator] json_ld",
        },
        systemPrompt:
          "You are a structured data expert. Output ONLY valid JSON-LD as raw JSON. No prose or code fences.",
        userPrompt: prompt,
        stage: "schema-generator",
        usageTaskType: "json_ld",
      });
    },
    async validateLayout(imagePaths, context) {
      return dispatch({
        task: {
          clientId,
          type: TaskType.LAYOUT_VALIDATION,
          complexity: TaskComplexity.MEDIUM,
          // The output cap is the layout_validation profile's max_output_tokens
          // (llm-profiles.json); the reply is bounded by the findings request.
          description: "[visual-qa] layout_validation",
        },
        // A machine-checkable result (scripts/verify-visual-qa.mjs verdictFor): prose is never a verdict.
        // Major defects fail the page as critical ones do; only minor ones may pass.
        systemPrompt: [
          "You are a meticulous web QA reviewer judging a rendered page from the attached screenshot(s).",
          "Identify defects in these criteria:",
          "1. Layout: spacing, overflow, alignment, clipping, overlap, contrast and responsiveness at the stated viewport.",
          "2. Copy legibility: body text and headings must read as real, specific copy. Defects include the same sentence or paragraph repeated across sections, navigation or button labels run together as body text, visible internal labels or placeholders (for example TRUST SIGNALS, SERVICE DETAIL, lorem ipsum, {{...}}, undefined), headings that only repeat the business name, empty FAQ answers, text too small or too low-contrast to read, and pages that are nearly empty.",
          "3. Imagery relevance: images must load and visibly relate to the business and the section they illustrate. Defects include broken or blank images, generic or unrelated stock imagery, images showing a different trade or business, distorted or obviously AI-garbled images, and visible watermarks.",
          "4. The page itself: a login, SSO, authentication, error or placeholder page instead of the site is a critical defect.",
          'Severity: "critical" = the page fails its purpose or a visitor cannot use it; "major" = a visitor would notice it and lose trust, or the copy/imagery defects above; "minor" = polish only.',
          'Respond with ONLY one JSON object and nothing else: {"verdict":"pass"|"fail"|"blocked","defects":[{"severity":"critical"|"major"|"minor","description":"..."}],"summary":"..."}.',
          'Use "fail" when at least one defect is critical or major; "pass" only when you could fully inspect every screenshot and found no critical or major defect; "blocked" whenever you cannot judge a screenshot.',
        ].join(" "),
        userPrompt: `Evaluate the attached screenshot(s) for layout, copy-legibility and imagery-relevance defects. ${context}`,
        stage: "visual-qa",
        usageTaskType: "layout_validation",
        images: imagePaths.map(imageToDataUri),
        json: true,
      });
    },
    async strategize(task, systemPrompt, userPrompt, images) {
      return dispatch({
        task: { ...task, clientId, description: task.description ?? "[intelligence] improve_op" },
        systemPrompt,
        userPrompt,
        stage: task.stage ?? "competitive-intelligence",
        usageTaskType: task.type,
        images: images?.map(imageToDataUri),
      });
    },
    recordUsage(stage, taskType, inputTokens, outputTokens, costUsd, model) {
      pushUsage({
        stage,
        taskType,
        provider: DEEPSEEK_PROVIDER,
        model,
        inputTokens,
        outputTokens,
        costUsd,
        status: "success",
      });
    },
    flushUsage() {
      const output = [...usageBuffer];
      usageBuffer.length = 0;
      return output;
    },
  };
}
