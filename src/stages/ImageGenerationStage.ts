// L9_META: layer=stage, role=image_generation, stage_index=7, status=active, version=1.0.0
//
// Fills ONLY the image slots the planner marked `generated`. Provided and
// source-site slots are already resolved by ImageAssetPlanningStage. Generation
// is cached by a stable request fingerprint, so an identical rerun makes no
// provider call; every call is charged against the build budget; and each output
// is inspected and recorded in the image asset manifest. A no-op when the plan
// has no generated slots.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import {
  type AssetSpec,
  type BuildContext,
  clientAssetRoot,
  clientPersistentAssetRoot,
  type ImageSlotSpec,
} from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { EvidenceKind } from "../pipeline/evidence/EvidenceReference.js";
import {
  buildImageAssetManifest,
  type ImageAssetManifest,
  manifestGeneratedAt,
  type ResolvedImageAsset,
} from "../pipeline/evidence/ImageAssetManifest.js";
import type { ImageGenerationBrief } from "../pipeline/evidence/ImageAssetPlan.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { createImageGenerator } from "../services/images/GeminiImageGenerator.js";
import { MissingAltTextError, resolveAltText } from "../services/images/ImageAltText.js";
import { ImageBudget, ImageBudgetExceededError } from "../services/images/ImageBudget.js";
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

type ResolveAssetParams = {
  generator: ImageGenerator;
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
  version = "2.2.0";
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
    const generator =
      this.generatorOverride ?? createImageGenerator({ model: assets.generation?.model });
    if (!generator) {
      throw new BuildError(
        "MISSING_INPUT",
        "Image generation is required by the plan but no image provider is configured (set GEMINI_API_KEY)",
      );
    }
    const budget = new ImageBudget(assets.generation?.budgetUsd);
    const compiler = assets.generation?.promptCompiler ?? "default";
    const model = assets.generation?.model ?? "gemini-2.5-flash-image";
    const cacheRoot = resolve(clientPersistentAssetRoot(ctx), "generated");
    mkdirSync(cacheRoot, { recursive: true });
    const optimizations: ImageOptimizationRecord[] = [];

    for (const planned of generatedSlots) {
      if (planned.resolution.source !== "generated") continue;
      // The plan is the slot authority: blueprint-driven slots exist only in
      // the plan (the planner merges spec slots into it), so a redesign
      // client with no spec-authored slots must still generate. Looking
      // slots up in assets.imageSlots alone skipped every planned asset for
      // quantumaipartners_com — 20 "generated", zero images shipped.
      const specSlot = (assets.imageSlots ?? []).find(
        (candidate) => candidate.id === planned.slotId,
      );
      const slot: ImageSlotSpec = {
        id: planned.slotId,
        placement: planned.placement,
        required: planned.required,
        ...(specSlot?.altText ? { altText: specSlot.altText } : {}),
      };
      const brief = planned.resolution.compiledBrief;
      const compiled = compileImagePrompt(brief, { compiler, designTokens: ctx.designTokens });
      const fingerprint = createHash("sha256")
        .update(
          canonicalJson({
            slotId: brief.slotId,
            brief,
            prompt: compiled.prompt,
            compiler: compiled.compiler,
            compilerVersion: compiled.compilerVersion,
            model,
            aspectRatio: brief.aspectRatio,
            imageSize: brief.imageSize,
          }),
        )
        .digest("hex");

      const resolved = await this.resolveAsset(ctx, {
        generator,
        budget,
        cacheRoot,
        slot,
        brief,
        prompt: compiled.prompt,
        fingerprint,
        optimizations,
      });
      ctx.resolvedImages.set(slot.placement, resolved);
    }
    writeOptimizationEvidence(clientAssetRoot(ctx), optimizations);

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
      { generated: generatedSlots.length, spentUsd: Number(budget.spent.toFixed(4)) },
      "Image generation complete",
    );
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
    const variants = writeVariants(absolutePath, outputFileName, optimizedSet);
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
      ...(variants.length ? { variants } : {}),
    };
  }

  private async generateAndCache(
    params: ResolveAssetParams,
  ): Promise<CacheMetadata & { bytes: Buffer }> {
    const { generator, budget, cacheRoot, slot, brief, prompt, fingerprint } = params;
    const metaPath = resolve(cacheRoot, `${fingerprint}.json`);
    let result: Awaited<ReturnType<typeof generator.generate>> | undefined;
    try {
      result = await generator.generate({
        prompt,
        aspectRatio: brief.aspectRatio,
        imageSize: brief.imageSize,
      });
    } catch (error) {
      throw new BuildError(
        "CONTENT_GENERATION_FAILED",
        `Image generation failed for slot ${slot.id}: ${String(error)}`,
      );
    }
    const cost = result.estimatedCostUsd ?? 0;
    try {
      budget.charge(cost);
    } catch (error) {
      if (error instanceof ImageBudgetExceededError)
        throw new BuildError("VALIDATION_FAILED", error.message);
      throw error;
    }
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
