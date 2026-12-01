// L9_META: layer=service, role=llm_profile_config, status=active, version=1.0.0
//
// Model configuration for the single DeepSeek adapter (ADR-0020). Callers name a task
// profile; this module maps the profile to {model, vision_model, parameters} and owns the
// verified pricing table. Model ids and prices are configuration, not code: they live in
// llm-profiles.json beside this module and can be overridden per deployment with an
// overlay file named by LLM_PROFILES_FILE, with no code change.
//
// This is not a router: there is one provider, one model per profile, no fallback and no
// escalation. A profile that names a model with no configured pricing is refused.

import { readFileSync } from "node:fs";

export interface ModelPricing {
  cacheHitPerMTok: number;
  cacheMissPerMTok: number;
  outputPerMTok: number;
  vision: boolean;
}

export const REASONING_EFFORTS = ["low", "high", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/**
 * Request parameters a profile may pin. Verified against
 * https://api-docs.deepseek.com/api/create-chat-completion (2026-11-29): temperature 0..2
 * and top_p (0,1] apply in non-thinking mode only; reasoning_effort applies only when a
 * call enables thinking.
 */
export interface ProfileParameters {
  temperature?: number;
  top_p?: number;
  reasoning_effort?: ReasoningEffort;
}

export interface ResolvedProfile {
  profile: string;
  model: string;
  pricing: ModelPricing;
  visionModel: string;
  visionPricing: ModelPricing;
  parameters: ProfileParameters;
  /** The profile's output-token cap, when it sets one; it replaces the call's own figure. */
  maxOutputTokens?: number;
}

interface RawProfile {
  model?: string;
  vision_model?: string;
  parameters?: ProfileParameters;
  max_output_tokens?: number;
}

interface RawConfig {
  schema?: string;
  provider?: string;
  pricing?: Record<string, Record<string, unknown>>;
  defaults?: RawProfile;
  profiles?: Record<string, RawProfile>;
}

export interface LlmModelConfig {
  provider: "deepseek";
  pricing: Readonly<Record<string, ModelPricing>>;
  defaults: Required<Pick<RawProfile, "model" | "vision_model">> & {
    parameters: ProfileParameters;
  };
  profiles: Readonly<Record<string, RawProfile>>;
}

/** Thrown for any invalid model configuration; the adapter maps it to LLM_CALL_FAILED. */
export class LlmConfigError extends Error {
  override name = "LlmConfigError";
}

const SCHEMA = "website-bot.llm-profiles/v1";
const SHIPPED_URL = new URL("./llm-profiles.json", import.meta.url);
const PROFILE_KEYS = new Set(["model", "vision_model", "parameters", "max_output_tokens"]);
/** Upper sanity bound for a profile's output cap; a larger figure is a configuration error. */
const MAX_OUTPUT_TOKENS_LIMIT = 8_192;
const PARAMETER_KEYS = new Set(["temperature", "top_p", "reasoning_effort"]);

function bad(source: string, message: string): never {
  throw new LlmConfigError(`LLM profile config (${source}): ${message}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePricing(source: string, raw: unknown): Record<string, ModelPricing> {
  if (raw === undefined) return {};
  if (!isObject(raw)) bad(source, "pricing must be an object");
  const out: Record<string, ModelPricing> = {};
  for (const [model, entry] of Object.entries(raw)) {
    if (!isObject(entry)) bad(source, `pricing.${model} must be an object`);
    const num = (key: string): number => {
      const value = entry[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
        bad(source, `pricing.${model}.${key} must be a non-negative number`);
      return value;
    };
    if (typeof entry.vision !== "boolean") bad(source, `pricing.${model}.vision must be boolean`);
    out[model] = {
      cacheHitPerMTok: num("cache_hit_per_mtok"),
      cacheMissPerMTok: num("cache_miss_per_mtok"),
      outputPerMTok: num("output_per_mtok"),
      vision: entry.vision,
    };
  }
  return out;
}

function parseParameters(source: string, where: string, raw: unknown): ProfileParameters {
  if (raw === undefined) return {};
  if (!isObject(raw)) bad(source, `${where}.parameters must be an object`);
  for (const key of Object.keys(raw))
    if (!PARAMETER_KEYS.has(key))
      bad(source, `${where}.parameters.${key} is not a known parameter`);
  const out: ProfileParameters = {};
  if (raw.temperature !== undefined) {
    const t = raw.temperature;
    if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || t > 2)
      bad(source, `${where}.parameters.temperature must be a number in [0, 2]`);
    out.temperature = t;
  }
  if (raw.top_p !== undefined) {
    const p = raw.top_p;
    if (typeof p !== "number" || !Number.isFinite(p) || p <= 0 || p > 1)
      bad(source, `${where}.parameters.top_p must be a number in (0, 1]`);
    out.top_p = p;
  }
  if (raw.reasoning_effort !== undefined) {
    const e = raw.reasoning_effort;
    if (typeof e !== "string" || !(REASONING_EFFORTS as readonly string[]).includes(e))
      bad(
        source,
        `${where}.parameters.reasoning_effort must be one of ${REASONING_EFFORTS.join(", ")}`,
      );
    out.reasoning_effort = e as ReasoningEffort;
  }
  return out;
}

function parseProfile(source: string, where: string, raw: unknown): RawProfile {
  if (!isObject(raw)) bad(source, `${where} must be an object`);
  for (const key of Object.keys(raw))
    if (!PROFILE_KEYS.has(key)) bad(source, `${where}.${key} is not a known profile field`);
  const out: RawProfile = {};
  for (const key of ["model", "vision_model"] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "")
      bad(source, `${where}.${key} must be a non-empty string`);
    out[key] = value.trim();
  }
  if (raw.parameters !== undefined) out.parameters = parseParameters(source, where, raw.parameters);
  if (raw.max_output_tokens !== undefined) {
    const cap = raw.max_output_tokens;
    if (
      typeof cap !== "number" ||
      !Number.isInteger(cap) ||
      cap < 1 ||
      cap > MAX_OUTPUT_TOKENS_LIMIT
    )
      bad(
        source,
        `${where}.max_output_tokens must be an integer in [1, ${MAX_OUTPUT_TOKENS_LIMIT}]`,
      );
    out.max_output_tokens = cap;
  }
  return out;
}

function parseDocument(source: string, text: string): RawConfig {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    bad(source, "not valid JSON");
  }
  if (!isObject(doc)) bad(source, "must be a JSON object");
  if (doc.schema !== undefined && doc.schema !== SCHEMA) bad(source, `schema must be ${SCHEMA}`);
  if (doc.provider !== undefined && doc.provider !== "deepseek")
    bad(source, "provider must be deepseek (ADR-0020: one text provider, no selection)");
  return doc as RawConfig;
}

function merge(
  source: string,
  base: LlmModelConfig | undefined,
  raw: RawConfig,
  profileNames: readonly string[],
): LlmModelConfig {
  const names = new Set(profileNames);
  const profiles: Record<string, RawProfile> = { ...(base?.profiles ?? {}) };
  if (raw.profiles !== undefined) {
    if (!isObject(raw.profiles)) bad(source, "profiles must be an object");
    for (const [name, entry] of Object.entries(raw.profiles)) {
      if (!names.has(name)) bad(source, `profiles.${name} is not a task profile`);
      const parsed = parseProfile(source, `profiles.${name}`, entry);
      const prior = profiles[name] ?? {};
      profiles[name] = {
        ...prior,
        ...parsed,
        parameters: { ...(prior.parameters ?? {}), ...(parsed.parameters ?? {}) },
      };
    }
  }
  const rawDefaults =
    raw.defaults === undefined ? {} : parseProfile(source, "defaults", raw.defaults);
  const model = rawDefaults.model ?? base?.defaults.model;
  const visionModel = rawDefaults.vision_model ?? base?.defaults.vision_model;
  if (!model || !visionModel) bad(source, "defaults.model and defaults.vision_model are required");
  return {
    provider: "deepseek",
    pricing: { ...(base?.pricing ?? {}), ...parsePricing(source, raw.pricing) },
    defaults: {
      model,
      vision_model: visionModel,
      parameters: { ...(base?.defaults.parameters ?? {}), ...(rawDefaults.parameters ?? {}) },
    },
    profiles,
  };
}

/** The shipped configuration, read once. An invalid shipped file is a code defect. */
export function loadShippedLlmModelConfig(profileNames: readonly string[]): LlmModelConfig {
  const source = "src/services/llm-profiles.json";
  const config = merge(
    source,
    undefined,
    parseDocument(source, readFileSync(SHIPPED_URL, "utf8")),
    profileNames,
  );
  for (const name of profileNames)
    if (!(name in config.profiles)) bad(source, `profiles.${name} is missing`);
  return config;
}

export interface LoadLlmModelConfigOptions {
  env: NodeJS.ProcessEnv;
  profileNames: readonly string[];
  shipped: LlmModelConfig;
}

/**
 * Effective configuration: shipped file, then the LLM_PROFILES_FILE overlay, then the
 * DEEPSEEK_MODEL / DEEPSEEK_VISION_MODEL defaults. A configured overlay that cannot be
 * read or parsed fails closed.
 */
export function loadLlmModelConfig(options: LoadLlmModelConfigOptions): LlmModelConfig {
  const { env, profileNames, shipped } = options;
  let config = shipped;
  const overlayPath = env.LLM_PROFILES_FILE?.trim();
  if (overlayPath) {
    const source = "LLM_PROFILES_FILE";
    let text: string;
    try {
      text = readFileSync(overlayPath, "utf8");
    } catch {
      bad(source, "file cannot be read");
    }
    config = merge(source, config, parseDocument(source, text), profileNames);
  }
  const envModel = env.DEEPSEEK_MODEL?.trim();
  const envVision = env.DEEPSEEK_VISION_MODEL?.trim();
  if (envModel || envVision) {
    config = {
      ...config,
      defaults: {
        ...config.defaults,
        model: envModel || config.defaults.model,
        vision_model: envVision || config.defaults.vision_model,
      },
    };
  }
  return config;
}

/**
 * Resolve one task profile. A profile's own model beats the defaults. The model and the
 * vision model must both have configured pricing; whether the vision model accepts
 * images is checked by the adapter when a call carries images.
 */
export function resolveProfile(config: LlmModelConfig, profile: string): ResolvedProfile {
  const entry = config.profiles[profile];
  if (!entry) bad("effective", `no task profile ${profile}`);
  const model = entry.model ?? config.defaults.model;
  const visionModel = entry.vision_model ?? config.defaults.vision_model;
  const allowed = Object.keys(config.pricing).join(", ");
  const pricing = config.pricing[model];
  if (!pricing)
    throw new LlmConfigError(
      `DEEPSEEK_MODEL ${model} (profile ${profile}) has no verified pricing; allowed: ${allowed}`,
    );
  const visionPricing = config.pricing[visionModel];
  if (!visionPricing)
    throw new LlmConfigError(
      `DEEPSEEK_VISION_MODEL ${visionModel} (profile ${profile}) has no verified pricing; allowed: ${allowed}`,
    );
  return {
    profile,
    model,
    pricing,
    visionModel,
    visionPricing,
    parameters: { ...config.defaults.parameters, ...(entry.parameters ?? {}) },
    ...(entry.max_output_tokens === undefined ? {} : { maxOutputTokens: entry.max_output_tokens }),
  };
}
