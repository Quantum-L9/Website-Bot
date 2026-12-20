// L9_META: layer=test, role=image_generation_degrade_contract, status=active, version=1.0.0
//
// Campaign 8 WB-5b (spec D3 / WB-5): "Build with no Gemini key completes when
// only optional slots need images." An unconfigured or failing image provider
// leaves an optional slot to the template fallback and records a typed warning;
// a required slot still fails the build. No live provider is called.

import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import test, { afterEach, beforeEach } from "node:test";
import type { BuildContext, ImageSlotSpec } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { PipelineRunner } from "../../src/pipeline/PipelineRunner.js";
import type {
  ImageGenerationRequest,
  ImageGenerationResult,
  ImageGenerator,
} from "../../src/services/images/ImageGenerator.js";
import { ImageAssetPlanningStage } from "../../src/stages/ImageAssetPlanningStage.js";
import {
  IMAGE_DEGRADATION_FILE,
  type ImageGenerationDegradation,
  ImageGenerationStage,
} from "../../src/stages/ImageGenerationStage.js";
import { ImageValidationStage } from "../../src/stages/ImageValidationStage.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNoaGgAAAMEAYEezv+mAAAAAElFTkSuQmCC",
  "base64",
);

/** Shaped like a Google API key (assembled here so the source holds no key-shaped literal). */
const FAKE_GOOGLE_KEY = ["AIza", "placeholder".padEnd(35, "0")].join("");

/** A provider that is down, and whose error quotes its request URL with the key. */
class DownGenerator implements ImageGenerator {
  calls = 0;
  async generate(_request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    this.calls += 1;
    throw new Error(
      `Gemini image generation failed: HTTP 503 at https://generativelanguage.googleapis.com/v1/models/x:generate?key=${FAKE_GOOGLE_KEY}`,
    );
  }
}

class WorkingGenerator implements ImageGenerator {
  calls = 0;
  async generate(_request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    this.calls += 1;
    return { bytes: PNG, mimeType: "image/png", model: "test-gen", estimatedCostUsd: 0 };
  }
}

const slot = (id: string, placement: string, required: boolean): ImageSlotSpec => ({
  id,
  placement,
  required,
  preferredSources: ["generated"],
  generation: { intent: `Illustration for ${id}` },
  altText: `Authored illustration for ${id}`,
});

const OPTIONAL = [
  slot("og-image", "global:og-image", false),
  slot("services-card", "/services:service", false),
];

const contexts: BuildContext[] = [];
function contextWith(clientId: string, slots: ImageSlotSpec[]): BuildContext {
  const ctx = fixtureContext({
    client_id: clientId,
    assets: { imageSlots: slots, generation: { enabled: true, budgetUsd: 5, model: "test-gen" } },
  });
  contexts.push(ctx);
  return ctx;
}

const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY"] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
});
afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  for (const ctx of contexts.splice(0)) {
    cleanupContext(ctx);
    rmSync(resolve("build", "assets", ctx.clientId), { recursive: true, force: true });
  }
});

const degradation = (ctx: BuildContext): ImageGenerationDegradation =>
  JSON.parse(readFileSync(join(ctx.evidenceStore.rootDir, IMAGE_DEGRADATION_FILE), "utf-8"));

void test("WB-5b: with no image key, a build whose generated slots are all optional completes and validates", async () => {
  const ctx = contextWith("wb5b-no-key-client", OPTIONAL);
  await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
  assert.deepEqual(
    ctx.imageAssetPlan?.assets.map((asset) => asset.resolution.source),
    ["generated", "generated"],
  );
  await new ImageGenerationStage().run(ctx);
  assert.equal(ctx.resolvedImages?.size ?? 0, 0, "no image was delivered for either slot");
  // The template fallback: the site assembles and image QA passes without them.
  await realizeCompilerPathFixture(ctx);
  await new ImageValidationStage().run(ctx);

  const record = degradation(ctx);
  assert.equal(record.schema, "website-bot.image-generation-degradation/v1");
  assert.equal(record.buildId, ctx.buildId);
  assert.deepEqual(
    record.slots.map((entry) => [entry.slotId, entry.code]),
    [
      ["og-image", "IMAGE_PROVIDER_UNCONFIGURED"],
      ["services-card", "IMAGE_PROVIDER_UNCONFIGURED"],
    ],
  );
  assert.match(record.slots[0]?.reason ?? "", /GEMINI_API_KEY/);
});

void test("WB-5b: a failing provider degrades optional slots, is asked once, and no key reaches the record", async () => {
  const ctx = contextWith("wb5b-down-client", OPTIONAL);
  const provider = new DownGenerator();
  await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
  await new ImageGenerationStage(provider).run(ctx);
  assert.equal(provider.calls, 1, "the second optional slot is not sent to a provider that failed");
  const record = degradation(ctx);
  assert.deepEqual(
    record.slots.map((entry) => entry.code),
    ["IMAGE_PROVIDER_UNAVAILABLE", "IMAGE_PROVIDER_UNAVAILABLE"],
  );
  assert.match(record.slots[0]?.reason ?? "", /HTTP 503/);
  const raw = readFileSync(join(ctx.evidenceStore.rootDir, IMAGE_DEGRADATION_FILE), "utf-8");
  assert.ok(!raw.includes(FAKE_GOOGLE_KEY), "the provider's key is redacted");
  assert.equal((await ctx.evidenceStore.readImageAssets())?.value.assets.length, 0);
});

void test("WB-5b: a required slot still fails the build when the provider fails or is not configured", async () => {
  const failing = contextWith("wb5b-required-down-client", [
    slot("og-image", "global:og-image", true),
  ]);
  await new ImageAssetPlanningStage({ compilerRealization: true }).run(failing);
  await assert.rejects(
    new ImageGenerationStage(new DownGenerator()).run(failing),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "CONTENT_GENERATION_FAILED" &&
      !error.message.includes(FAKE_GOOGLE_KEY),
  );
  const unconfigured = contextWith("wb5b-required-nokey-client", [
    slot("og-image", "global:og-image", true),
  ]);
  await new ImageAssetPlanningStage({ compilerRealization: true }).run(unconfigured);
  await assert.rejects(
    new ImageGenerationStage().run(unconfigured),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "MISSING_INPUT" &&
      /no image provider is configured/.test(error.message),
  );
});

void test("WB-5b: with a working provider every slot is filled and no degradation is recorded", async () => {
  const ctx = contextWith("wb5b-working-client", OPTIONAL);
  const provider = new WorkingGenerator();
  await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
  await new ImageGenerationStage(provider).run(ctx);
  assert.equal(provider.calls, 2);
  assert.equal(ctx.resolvedImages?.size, 2);
  assert.ok(!existsSync(join(ctx.evidenceStore.rootDir, IMAGE_DEGRADATION_FILE)));
});

void test("WB-5b: a degraded image-generation stage does not stop the run, even as a mandatory stage", async () => {
  const ctx = contextWith("wb5b-mandatory-client", OPTIONAL);
  await new ImageAssetPlanningStage({ compilerRealization: true }).run(ctx);
  const after: string[] = [];
  const runner = new PipelineRunner([], ["image-generation", "next"]);
  runner.register(new ImageGenerationStage(new DownGenerator())).register({
    name: "next",
    version: "1.0.0",
    async run() {
      after.push("next");
    },
  });
  await runner.run(ctx);
  assert.equal(ctx.stageResults.get("image-generation")?.ok, true);
  assert.deepEqual(after, ["next"]);
});
