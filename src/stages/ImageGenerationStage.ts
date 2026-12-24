// L9_META: layer=stage, role=image_generation, stage_index=7, status=active, version=1.0.0
//
// Fills ONLY the image slots the planner marked `generated`. Provided and
// source-site slots are already resolved by ImageAssetPlanningStage. Generation
// is cached by a stable request fingerprint, so an identical rerun makes no
// provider call; every call is charged against the build budget; and each output
// is inspected and recorded in the image asset manifest. A no-op when the plan
// has no generated slots.
//
// Degrade (Campaign 8 WB-5b, spec D3/WB-5): when the image provider is not
// configured or does not answer, an OPTIONAL slot is left to the template
// fallback (it is simply not delivered) and the build records a typed warning
// in <evidence root>/image-generation-degradation.json. A REQUIRED slot still
// fails the build, and so does any other failure (budget, optimisation, alt
// text). A cached image needs no provider and is always used.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import {
  type AssetSpec,
  type BuildContext,
  clientAssetRoot,
  clientPersistentAssetRoot,
  type ImageSlotSpec,
} from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { sanitizeEvidenceText } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import type { EvidenceKind } from "../pipeline/evidence/EvidenceReference.js";
import {
  buildImageAssetManifest,
  type ImageAssetManifest,
  manifestGeneratedAt,
  type ResolvedImageAsset,
} from "../pipeline/evidence/ImageAssetManifest.js";
import type { ImageGenerationBrief } from "../pipeline/evidence/ImageAssetPlan.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { MissingAltTextError, resolveAltText } from "../services/images/ImageAltText.js";
import { ImageBudget, ImageBudgetExceededError } from "../services/images/ImageBudget.js";
import { resolveImageGenerator } from "../services/images/ImageGenerationPort.js";
import type { ImageGenerator } from "../services/images/ImageGenerator.js";
import { EXTENSION_BY_MIME, inspectImage } from "../services/images/ImageInspector.js";
import type { ImageOptimizationRecord } from "../services/images/ImageOptimizer.js";
import { optimizationRecord } from "../services/images/ImageOptimizer.js";
import { compileImagePrompt } from "../services/images/ImagePromptCompiler.js";
import {
  optimizeOrFail,
  writeOptimizationEvidence,
  writeVariants,
} from "./ImageAssetPlanningStage.js";

const logger = createModuleLogger("stage:image-generation");

interface CacheMetadata {
  mimeType: string;
  model: string;
  prompt: string;
  estimatedCostUsd: number;
  /** Image config actually sent to the provider, and why it differs from the brief. */
  requestConfig?: { aspectRatio?: string; imageSize?: string };
  adjustments?: string[];
}

/** Shipped alt text for a generated slot; a missing description fails the build. */
function altOrFail(
  ctx: BuildContext,
  slot: ImageSlotSpec,
  candidates: Array<string | undefined>,
): string {
  try {
    return resolveAltText(slot, candidates, {
      businessName: ctx.domainSpec.business_name,
      routes: ctx.domainSpec.routes,
    });
  } catch (error) {
    if (error instanceof MissingAltTextError)
      throw new BuildError("VALIDATION_FAILED", error.message);
    throw error;
  }
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "image"
  );
}

/** Why a slot was left to the template fallback. */
export type ImageDegradationCode = "IMAGE_PROVIDER_UNCONFIGURED" | "IMAGE_PROVIDER_UNAVAILABLE";

export interface ImageGenerationDegradation {
  schema: "website-bot.image-generation-degradation/v1";
  buildId: string;
  stage: "image-generation";
  /** Optional slots left to the template fallback; empty when every slot was filled. */
  slots: Array<{ slotId: string; placement: string; code: ImageDegradationCode; reason: string }>;
}

export const IMAGE_DEGRADATION_FILE = "image-generation-degradation.json";

/** The provider could not produce an image for a slot (not configured, or it failed). */
class ImageProviderUnavailable extends Error {
  constructor(
    readonly code: ImageDegradationCode,
    message: string,
  ) {
    super(message);
  }
}

/** A provider error as it may be recorded: no credential, however the provider phrased it. */
function recordableReason(message: string): string {
  return sanitizeEvidenceText(message)
    .replace(/AIza[\w-]{20,}/g, "[REDACTED]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]")
    .slice(0, 500);
}

/** Runs a budget decision; a refusal fails the build. */
function withinBudget(decide: () => void): void {
  try {
    decide();
  } catch (error) {
    if (error instanceof ImageBudgetExceededError)
      throw new BuildError("VALIDATION_FAILED", error.message);
    throw error;
  }
}

type PlannedAsset = NonNullable<BuildContext["imageAssetPlan"]>["assets"][number];
type PromptCompilerName = NonNullable<Parameters<typeof compileImagePrompt>[1]>["compiler"];

/** The slot, brief, compiled prompt and cache fingerprint for one planned generated asset. */
function slotRequest(
  ctx: BuildContext,
  planned: PlannedAsset,
  brief: ImageGenerationBrief,
  assets: AssetSpec,
  compiler: PromptCompilerName,
  model: string,
): { slot: ImageSlotSpec; brief: ImageGenerationBrief; prompt: string; fingerprint: string } {
  // The plan is the slot authority: blueprint-driven slots exist only in
  // the plan (the planner merges spec slots into it), so a redesign
  // client with no spec-authored slots must still generate. Looking
  // slots up in assets.imageSlots alone skipped every planned asset for
  // quantumaipartners_com — 20 "generated", zero images shipped.
  const specSlot = (assets.imageSlots ?? []).find((candidate) => candidate.id === planned.slotId);
  const slot: ImageSlotSpec = {
    id: planned.slotId,
    placement: planned.placement,
    required: planned.required,
    ...(specSlot?.altText ? { altText: specSlot.altText } : {}),
  };
  const compiled = compileImagePrompt(brief, { compiler, designTokens: ctx.designTokens });
  // Only what the provider is asked. How wide the picture is drawn and what it is called change the
  // rendition and the page, never the picture, so they never buy it again.
  const { spansScreen: _wide, altText: _alt, ...asked } = brief;
  const fingerprint = createHash("sha256")
    .update(
      canonicalJson({
        slotId: brief.slotId,
        brief: asked,
        prompt: compiled.prompt,
        compiler: compiled.compiler,
        compilerVersion: compiled.compilerVersion,
        model,
        aspectRatio: brief.aspectRatio,
        imageSize: brief.imageSize,
      }),
    )
    .digest("hex");
  return { slot, brief, prompt: compiled.prompt, fingerprint };
}

/**
 * The degradation entry for an optional slot the provider could not fill. A
 * required slot is never degraded: it fails the build as it always has.
 */
function degradeOrThrow(
  slot: ImageSlotSpec,
  error: ImageProviderUnavailable,
  unconfiguredReason: string,
  providerDown: boolean,
): ImageGenerationDegradation["slots"][number] {
  if (slot.required && error.code === "IMAGE_PROVIDER_UNCONFIGURED")
    throw new BuildError(
      "MISSING_INPUT",
      `Image generation is required by the plan but no image provider is configured (${unconfiguredReason}); required slot ${slot.id} has no cached image`,
    );
  if (slot.required)
    throw new BuildError(
      "CONTENT_GENERATION_FAILED",
      `Image generation failed for slot ${slot.id}: ${recordableReason(error.message)}`,
    );
  const code = providerDown ? "IMAGE_PROVIDER_UNAVAILABLE" : error.code;
  logger.warn(
    { slotId: slot.id, placement: slot.placement, code },
    "Optional image slot left to the template fallback",
  );
  return {
    slotId: slot.id,
    placement: slot.placement,
    code,
    reason: recordableReason(error.message),
  };
}

type ResolveAssetParams = {
  /** Absent when the provider is not configured: only cached images can be served. */
  generator: ImageGenerator | undefined;
  unconfiguredReason: string;
  budget: ImageBudget;
  cacheRoot: string;
  slot: ImageSlotSpec;
  brief: ImageGenerationBrief;
  prompt: string;
  fingerprint: string;
  optimizations: ImageOptimizationRecord[];
};

function compareKeys(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort(compareKeys)
      .map(
        (key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`,
      )
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The image manifest this build already recorded, if it is readable. */
async function priorImageManifest(ctx: BuildContext): Promise<ImageAssetManifest | undefined> {
  if (ctx.dryRun) return undefined;
  try {
    return (await ctx.evidenceStore.readImageAssets())?.value;
  } catch {
    return undefined;
  }
}

export class ImageGenerationStage implements Stage {
  name = "image-generation";
  version = "2.4.0";
  evidence = {
    inputs: (_ctx: BuildContext) => [],
    // Overwrite image_assets with the complete (provided + source-site + generated)
    // manifest only when there are generated slots to fill. With none, the stage
    // no-ops and planning's image_assets evidence stands.
    outputs: (ctx: BuildContext): EvidenceKind[] => {
      const generated = ctx.imageAssetPlan?.assets.some(
        (asset) => asset.resolution.source === "generated",
      );
      return ctx.dryRun || !generated ? [] : ["image_assets"];
    },
    resumable: false,
    externalMutation: false,
  };

  constructor(private readonly generatorOverride?: ImageGenerator) {}

  async run(ctx: BuildContext): Promise<void> {
    const plan = ctx.imageAssetPlan;
    const generatedSlots =
      plan?.assets.filter((asset) => asset.resolution.source === "generated") ?? [];
    if (!plan || generatedSlots.length === 0) {
      logger.info("No generated image slots; skipping image generation");
      return;
    }
    if (ctx.dryRun) {
      logger.info({ count: generatedSlots.length }, "[dry-run] Would generate missing images");
      return;
    }

    // A spec without an `assets` block is legitimate: under REDESIGN_IMPROVE the
    // blueprint's visual requirements, not the spec, decide that imagery must be
    // generated (L2-S14-001).
    const assets: AssetSpec = ctx.domainSpec.assets ?? {};
    ctx.resolvedImages ??= new Map();
    const resolution = this.generatorOverride
      ? ({ status: "configured", generator: this.generatorOverride } as const)
      : resolveImageGenerator({ model: assets.generation?.model });
    const generator = resolution.status === "configured" ? resolution.generator : undefined;
    const unconfiguredReason = resolution.status === "configured" ? "" : resolution.reason;
    const degraded: ImageGenerationDegradation["slots"] = [];
    // Once the provider has failed, the remaining optional slots are not sent to it.
    let providerDown: ImageProviderUnavailable | undefined;
    const budget = new ImageBudget(assets.generation?.budgetUsd);
    const compiler = assets.generation?.promptCompiler ?? "default";
    const model = assets.generation?.model ?? "gemini-2.5-flash-image";
    const cacheRoot = resolve(clientPersistentAssetRoot(ctx), "generated");
    mkdirSync(cacheRoot, { recursive: true });
    const optimizations: ImageOptimizationRecord[] = [];

    for (const planned of generatedSlots) {
      if (planned.resolution.source !== "generated") continue;
      const brief = planned.resolution.compiledBrief;
      const request = slotRequest(ctx, planned, brief, assets, compiler, model);
      const { slot } = request;
      try {
        const resolved = await this.resolveAsset(ctx, {
          ...request,
          generator: providerDown && !slot.required ? undefined : generator,
          unconfiguredReason: providerDown?.message ?? unconfiguredReason,
          budget,
          cacheRoot,
          optimizations,
        });
        ctx.resolvedImages.set(slot.placement, resolved);
      } catch (error) {
        if (!(error instanceof ImageProviderUnavailable)) throw error;
        if (generator && !slot.required && error.code === "IMAGE_PROVIDER_UNAVAILABLE")
          providerDown ??= error;
        degraded.push(degradeOrThrow(slot, error, unconfiguredReason, Boolean(providerDown)));
      }
    }
    writeOptimizationEvidence(clientAssetRoot(ctx), optimizations);
    this.recordDegradation(ctx, degraded);

    // Rebuild the manifest so it covers provided + source-site + generated assets.
    ctx.imageAssetManifest = buildImageAssetManifest(
      ctx.buildId,
      ctx.clientId,
      manifestGeneratedAt(ctx.buildId, ctx.startedAt, await priorImageManifest(ctx)),
      [...ctx.resolvedImages.values()],
    );
    const manifestDir = resolve(clientAssetRoot(ctx), "manifests");
    mkdirSync(manifestDir, { recursive: true });
    writeFileSync(
      resolve(manifestDir, "image-asset-manifest.json"),
      `${JSON.stringify(ctx.imageAssetManifest, null, 2)}\n`,
      "utf-8",
    );
    await ctx.evidenceStore.writeImageAssets(ctx.imageAssetManifest);

    logger.info(
      {
        generated: generatedSlots.length - degraded.length,
        degraded: degraded.length,
        spentUsd: Number(budget.spent.toFixed(4)),
      },
      "Image generation complete",
    );
  }

  /** The build's typed record of the slots left to the template fallback (empty when none). */
  private recordDegradation(ctx: BuildContext, slots: ImageGenerationDegradation["slots"]): void {
    const path = join(ctx.evidenceStore.rootDir, IMAGE_DEGRADATION_FILE);
    // Nothing to record, and no earlier record of this build to supersede.
    if (slots.length === 0 && !existsSync(path)) return;
    mkdirSync(ctx.evidenceStore.rootDir, { recursive: true });
    const record: ImageGenerationDegradation = {
      schema: "website-bot.image-generation-degradation/v1",
      buildId: ctx.buildId,
      stage: "image-generation",
      slots,
    };
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
  }

  private async resolveAsset(
    ctx: BuildContext,
    params: ResolveAssetParams,
  ): Promise<ResolvedImageAsset> {
    const { cacheRoot, slot, fingerprint } = params;
    const metaPath = resolve(cacheRoot, `${fingerprint}.json`);
    const cached = this.readCache(cacheRoot, fingerprint, metaPath);
    const materialized = cached ?? (await this.generateAndCache(params));
    const { bytes, model: usedModel, estimatedCostUsd: cost } = materialized;

    // The provider may not honour the slot's ratio or size (unsupported ratio,
    // no size tiers): the optimiser crops and resizes to the slot regardless.
    const optimizableSlot = {
      id: slot.id,
      placement: slot.placement,
      aspectRatio: params.brief.aspectRatio,
      ...(params.brief.spansScreen ? { spansScreen: true } : {}),
    };
    const optimizedSet = await optimizeOrFail(bytes, { ...slot, ...optimizableSlot });
    const optimized = optimizedSet.image;
    const record = optimizationRecord(optimizableSlot, "generated", optimized);
    record.adjustments = [...(materialized.adjustments ?? []), ...record.adjustments];
    params.optimizations.push(record);
    const inspected = inspectImage(optimized.bytes);
    const extension = optimized.extension;
    const absolutePath = resolve(
      cacheRoot,
      `${fingerprint}-${inspected.sha256.slice(0, 16)}.${extension}`,
    );
    writeFileSync(absolutePath, optimized.bytes);
    const outputFileName = `${slugify(slot.id)}.${extension}`;
    const variants = writeVariants(absolutePath, outputFileName, optimizedSet.variants);
    return {
      slotId: slot.id,
      placement: slot.placement,
      source: "generated",
      absolutePath,
      outputFileName,
      altText: altOrFail(ctx, slot, [
        slot.altText,
        params.brief.altText,
        params.brief.subject,
        params.brief.intent,
      ]),
      mimeType: inspected.mimeType,
      width: inspected.width,
      height: inspected.height,
      byteLength: inspected.byteLength,
      sha256: inspected.sha256,
      promptHash: fingerprint,
      model: usedModel,
      estimatedCostUsd: cost,
      disposition: "approved-client-owned",
      provenanceWarnings: [],
      ...(params.brief.spansScreen ? { spansScreen: true } : {}),
      ...(variants.length ? { variants } : {}),
    };
  }

  private async generateAndCache(
    params: ResolveAssetParams,
  ): Promise<CacheMetadata & { bytes: Buffer }> {
    const { generator, budget, cacheRoot, brief, prompt, fingerprint } = params;
    const metaPath = resolve(cacheRoot, `${fingerprint}.json`);
    if (!generator)
      throw new ImageProviderUnavailable("IMAGE_PROVIDER_UNCONFIGURED", params.unconfiguredReason);
    withinBudget(() => budget.reserve(generator.costPerImageUsd ?? 0));
    let result: Awaited<ReturnType<ImageGenerator["generate"]>>;
    try {
      result = await generator.generate({
        prompt,
        aspectRatio: brief.aspectRatio,
        imageSize: brief.imageSize,
      });
    } catch (error) {
      throw new ImageProviderUnavailable(
        "IMAGE_PROVIDER_UNAVAILABLE",
        error instanceof Error ? error.message : String(error),
      );
    }
    const cost = result.estimatedCostUsd ?? 0;
    const bytes = result.bytes;
    const mimeType = result.mimeType;
    const usedModel = result.model;
    const extension = EXTENSION_BY_MIME[mimeType] ?? "png";
    writeFileSync(resolve(cacheRoot, `${fingerprint}.${extension}`), bytes);
    const metadata: CacheMetadata = {
      mimeType,
      model: usedModel,
      prompt,
      estimatedCostUsd: cost,
      ...(result.requestConfig ? { requestConfig: result.requestConfig } : {}),
      ...(result.adjustments?.length ? { adjustments: result.adjustments } : {}),
    };
    writeFileSync(metaPath, `${JSON.stringify(metadata, null, 2)}\n`, "utf-8");
    // Kept first: a picture that was paid for and then exceeds the budget is never bought again.
    withinBudget(() => budget.charge(cost));
    return { ...metadata, bytes };
  }

  private readCache(
    cacheRoot: string,
    fingerprint: string,
    metaPath: string,
  ): (CacheMetadata & { bytes: Buffer }) | undefined {
    if (!existsSync(metaPath)) return undefined;
    try {
      const metadata = JSON.parse(readFileSync(metaPath, "utf-8")) as CacheMetadata;
      const extension = EXTENSION_BY_MIME[metadata.mimeType] ?? "png";
      const imagePath = resolve(cacheRoot, `${fingerprint}.${extension}`);
      if (!existsSync(imagePath)) return undefined;
      return { ...metadata, bytes: readFileSync(imagePath) };
    } catch {
      return undefined;
    }
  }
}
