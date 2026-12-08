// L9_META: layer=service, role=image_generation_port, status=active, version=1.0.0
//
// The image-generation port (campaign 8 D3, lane WB-5a). Stages ask the port for an
// ImageGenerator; the port reads the provider choice and its model, endpoint and cost
// from image-providers.json (overridable with an IMAGE_PROVIDERS_FILE overlay) and builds
// the one adapter registered for that provider. Gemini is the only adapter today; a
// different image provider is added by registering an adapter here and adding a config
// line, with no consumer change.
//
// When the provider's credential is absent the port returns a typed `not_configured`
// result instead of throwing, so the caller decides whether a missing image is fatal
// (a required slot) or recorded and skipped (an optional slot).
//
// Image generation never crosses the text adapter (ADR-0020): this module does not import
// services/llm.

import { readFileSync } from "node:fs";
import { stripTrailingSlashes } from "../../lib/text-trim.mjs";
import { GEMINI_CREDENTIAL_ENV, GeminiImageGenerator } from "./GeminiImageGenerator.js";
import type { ImageGenerator } from "./ImageGenerator.js";

export interface ImageProviderSettings {
  model: string;
  endpointBase: string;
  costPerImageUsd: number;
}

export interface ImageProviderConfig {
  provider: string;
  providers: Readonly<Record<string, ImageProviderSettings>>;
}

interface ImageAdapter {
  /** Environment names that may carry the provider credential, in precedence order. */
  credentialEnv: readonly string[];
  create(apiKey: string, settings: ImageProviderSettings): ImageGenerator;
}

/**
 * The registered adapters. Adding a provider = one entry here + one config line. Built on
 * first use so the adapter module and this port may import each other.
 */
let registry: Readonly<Record<string, ImageAdapter>> | undefined;
function adapters(): Readonly<Record<string, ImageAdapter>> {
  registry ??= {
    gemini: {
      credentialEnv: GEMINI_CREDENTIAL_ENV,
      create: (apiKey, settings) =>
        new GeminiImageGenerator({
          apiKey,
          model: settings.model,
          endpointBase: settings.endpointBase,
          costPerImageUsd: settings.costPerImageUsd,
        }),
    },
  };
  return registry;
}

export type ImageGeneratorResolution =
  | {
      status: "configured";
      provider: string;
      model: string;
      generator: ImageGenerator;
    }
  | {
      status: "not_configured";
      provider: string;
      model: string;
      /** Credential names that were checked; any one of them configures the provider. */
      missing: readonly string[];
      reason: string;
    };

/** Thrown only for an invalid configuration (never for an absent credential). */
export class ImageProviderConfigError extends Error {
  override name = "ImageProviderConfigError";
}

const SCHEMA = "website-bot.image-providers/v1";
const SHIPPED_SOURCE = "src/services/images/image-providers.json";

function bad(source: string, message: string): never {
  throw new ImageProviderConfigError(`Image provider config (${source}): ${message}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parse(
  source: string,
  text: string,
  base: ImageProviderConfig | undefined,
): ImageProviderConfig {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    bad(source, "not valid JSON");
  }
  if (!isObject(doc)) bad(source, "must be a JSON object");
  if (doc.schema !== undefined && doc.schema !== SCHEMA) bad(source, `schema must be ${SCHEMA}`);
  const providers: Record<string, ImageProviderSettings> = { ...(base?.providers ?? {}) };
  if (doc.providers !== undefined) {
    if (!isObject(doc.providers)) bad(source, "providers must be an object");
    for (const [name, raw] of Object.entries(doc.providers)) {
      if (!(name in adapters())) bad(source, `providers.${name} has no registered adapter`);
      if (!isObject(raw)) bad(source, `providers.${name} must be an object`);
      for (const key of Object.keys(raw))
        if (!["model", "endpoint_base", "cost_per_image_usd"].includes(key))
          bad(source, `providers.${name}.${key} is not a known field`);
      const prior = providers[name];
      const model = raw.model ?? prior?.model;
      const endpointBase = raw.endpoint_base ?? prior?.endpointBase;
      const cost = raw.cost_per_image_usd ?? prior?.costPerImageUsd;
      if (typeof model !== "string" || model.trim() === "")
        bad(source, `providers.${name}.model must be a non-empty string`);
      if (typeof endpointBase !== "string" || !endpointBase.startsWith("https://"))
        bad(source, `providers.${name}.endpoint_base must be an https:// URL`);
      if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0)
        bad(source, `providers.${name}.cost_per_image_usd must be a non-negative number`);
      providers[name] = {
        model: model.trim(),
        endpointBase: stripTrailingSlashes(endpointBase),
        costPerImageUsd: cost,
      };
    }
  }
  const provider = doc.provider ?? base?.provider;
  if (typeof provider !== "string" || !(provider in adapters()))
    bad(source, `provider must name a registered adapter (${Object.keys(adapters()).join(", ")})`);
  if (!providers[provider]) bad(source, `provider ${provider} has no settings`);
  return { provider, providers };
}

let shipped: ImageProviderConfig | undefined;
/** The shipped configuration. An invalid shipped file is a code defect. */
export function shippedImageProviderConfig(): ImageProviderConfig {
  shipped ??= parse(
    SHIPPED_SOURCE,
    readFileSync(new URL("./image-providers.json", import.meta.url), "utf8"),
    undefined,
  );
  return shipped;
}

/** The shipped provider's default image model (for evidence and cache keys). */
export function defaultImageModel(): string {
  const config = shippedImageProviderConfig();
  return config.providers[config.provider].model;
}

/** Effective configuration: shipped file, then the IMAGE_PROVIDERS_FILE overlay. */
export function loadImageProviderConfig(env: NodeJS.ProcessEnv = process.env): ImageProviderConfig {
  const base = shippedImageProviderConfig();
  const overlayPath = env.IMAGE_PROVIDERS_FILE?.trim();
  if (!overlayPath) return base;
  let text: string;
  try {
    text = readFileSync(overlayPath, "utf8");
  } catch {
    bad("IMAGE_PROVIDERS_FILE", "file cannot be read");
  }
  return parse("IMAGE_PROVIDERS_FILE", text, base);
}

export interface ResolveImageGeneratorOptions {
  env?: NodeJS.ProcessEnv;
  /** A per-build model (the spec's assets.generation.model) overriding the configured one. */
  model?: string;
  /** Explicit credential; otherwise read from the adapter's credential env names. */
  apiKey?: string;
}

/**
 * Resolve the configured image provider. Returns `not_configured` (never throws) when
 * the provider's credential is absent; throws ImageProviderConfigError only when the
 * configuration itself is invalid.
 */
export function resolveImageGenerator(
  options: ResolveImageGeneratorOptions = {},
): ImageGeneratorResolution {
  const env = options.env ?? process.env;
  const config = loadImageProviderConfig(env);
  const provider = config.provider;
  const adapter = adapters()[provider];
  const settings = config.providers[provider];
  const model = options.model?.trim() || settings.model;
  const apiKey =
    options.apiKey?.trim() ||
    adapter.credentialEnv.map((name) => env[name]?.trim()).find((value) => Boolean(value));
  if (!apiKey) {
    return {
      status: "not_configured",
      provider,
      model,
      missing: adapter.credentialEnv,
      reason: `Image provider ${provider} is not configured: set ${adapter.credentialEnv.join(" or ")}`,
    };
  }
  return {
    status: "configured",
    provider,
    model,
    generator: adapter.create(apiKey, { ...settings, model }),
  };
}
