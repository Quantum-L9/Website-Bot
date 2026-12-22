// L9_META: layer=test, role=resume_past_site_build_contract, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC1): a build killed after site-build, on a spec with an
// image, resumes through the real PipelineRunner and SpendLedger to a release
// receipt. Later stages rewrite evidence that earlier checkpoints digested
// (site-build rewrites assembly, generation rewrites image_assets, the
// finalizer rewrites release); those checkpoints must stay valid, the skipped
// assembler must restore the output directory it built into, and strict reuse
// must still refuse a genuinely changed input.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { PipelineRunner, type Stage } from "../../src/pipeline/PipelineRunner.js";
import { specDigest } from "../../src/pipeline/ResumeTarget.js";
import { SpendLedger } from "../../src/pipeline/SpendLedger.js";
import { ImageAssetPlanningStage } from "../../src/stages/ImageAssetPlanningStage.js";
import { ImageValidationStage } from "../../src/stages/ImageValidationStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import { RenderedSiteValidationStage } from "../../src/stages/RenderedSiteValidationStage.js";
import { SiteBuildStage } from "../../src/stages/SiteBuildStage.js";
import type { RenderSiteOptions, SiteRenderer } from "../../src/validation/rendered-site.js";
import { CompilerPathFixtureStage } from "../helpers/compilerPathFixture.js";
import { fakeAstroBuild, renderedReport } from "../helpers/fakeSiteBuild.js";
import { pngBytes } from "../helpers/redesignAssemblyFixture.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

process.env.BUILD_DB_PATH ??= join(mkdtempSync(join(tmpdir(), "wb-1-resume-db-")), "build.db");

const ROUTES = ["/", "/services", "/contact"];

function renderer(): SiteRenderer & { calls: number } {
  const value = {
    calls: 0,
    async render(options: RenderSiteOptions) {
      value.calls += 1;
      return renderedReport(options);
    },
  };
  return value;
}

/** Counts how often a real stage actually ran (not reused). */
function counted(stage: Stage, runs: Map<string, number>): Stage {
  return {
    name: stage.name,
    version: stage.version,
    evidence: stage.evidence,
    canResume: stage.canResume?.bind(stage),
    async run(ctx) {
      runs.set(stage.name, (runs.get(stage.name) ?? 0) + 1);
      return stage.run(ctx);
    },
  };
}

function imageContext(): BuildContext {
  const dir = mkdtempSync(join(tmpdir(), "wb-1-resume-assets-"));
  const photo = join(dir, "storefront.png");
  writeFileSync(photo, pngBytes("storefront-v1"));
  const ctx = fixtureContext();
  ctx.domainSpec.assets = {
    providedImages: [{ id: "storefront", path: photo, intendedPlacement: "/:hero" }],
  };
  return ctx;
}

function openLedger(ctx: BuildContext, resume: boolean): SpendLedger {
  return SpendLedger.open({
    buildId: ctx.buildId,
    clientId: ctx.clientId,
    mode: ctx.mode,
    buildIntent: ctx.buildIntent,
    specPath: "fixtures/spec.yaml",
    specDigest: specDigest({ spec: "wb-1" }),
    rootDir: ctx.evidenceStore.rootDir,
    resume,
  });
}

const throughBuild = (gate: SiteRenderer): Stage[] => [
  new ImageAssetPlanningStage({ compilerRealization: true }),
  new CompilerPathFixtureStage(),
  new ImageValidationStage(),
  new SiteBuildStage(fakeAstroBuild(ROUTES)),
  new RenderedSiteValidationStage(gate),
];

async function run(ctx: BuildContext, stages: Stage[], resume: boolean): Promise<void> {
  ctx.resume = resume;
  ctx.spendLedger = openLedger(ctx, resume);
  ctx.stageResults = new Map();
  const runner = new PipelineRunner();
  for (const stage of stages) runner.register(stage);
  await runner.run(ctx);
}

/** A resumed process starts with a fresh context: only the spec and the evidence survive. */
function freshProcess(ctx: BuildContext): void {
  ctx.outputDir = "";
  ctx.assemblyManifest = undefined;
  ctx.siteConfig = undefined;
  ctx.buildProof = undefined;
  ctx.distDir = undefined;
  ctx.imageAssetPlan = undefined;
  ctx.imageAssetManifest = undefined;
  ctx.resolvedImages = undefined;
  ctx.releaseReceipt = undefined;
}

void test("WB-1: a run killed after site-build on a spec with an image resumes to a release receipt", async () => {
  const ctx = imageContext();
  const outputDir = ctx.outputDir;
  try {
    // The process dies right after the browser gate: every checkpoint up to it
    // is on disk, nothing after it ran.
    await run(ctx, throughBuild(renderer()), false);
    const assemblyAfterBuild = (await ctx.evidenceStore.readAssembly())?.record.sha256;
    freshProcess(ctx);

    const runs = new Map<string, number>();
    const gate = renderer();
    await run(
      ctx,
      [...throughBuild(gate), new ReleaseReceiptStage()].map((stage) => counted(stage, runs)),
      true,
    );

    for (const reused of ["compiler-realization", "site-build", "rendered-site-validation"]) {
      assert.equal(ctx.stageResults.get(reused)?.skipped, true, `${reused} reused`);
      assert.equal(runs.get(reused), undefined, `${reused} did not run again`);
    }
    assert.equal(gate.calls, 0, "the browser gate was not re-run");
    assert.equal(runs.get("release-receipt"), 1);
    assert.equal(ctx.resumeIntent, true, "the runner recorded the run's resume intent");
    const receipt = await ctx.evidenceStore.readReleaseReceipt();
    assert.ok(receipt, "the resumed run wrote a release receipt");
    assert.equal(ctx.outputDir, outputDir, "the skipped assembler restored its output directory");
    assert.equal(ctx.assemblyManifest?.outputDir, outputDir);
    assert.ok(ctx.siteConfig?.images?.["/:hero"], "the skipped assembler restored its site config");
    assert.equal(
      (await ctx.evidenceStore.readAssembly())?.record.sha256,
      assemblyAfterBuild,
      "the assembly the build refreshed is the one the receipt binds",
    );
    const economics = JSON.parse(
      readFileSync(join(ctx.evidenceStore.rootDir, "build-economics.json"), "utf-8"),
    ) as { runs: Array<{ resumed_from?: string; reused_stages: string[] }> };
    assert.equal(economics.runs.at(-1)?.resumed_from, "release-receipt", "resume frontier");
    assert.deepEqual(economics.runs.at(-1)?.reused_stages, [
      "compiler-realization",
      "site-build",
      "rendered-site-validation",
    ]);
  } finally {
    cleanupContext(ctx);
  }
});

void test("WB-1: a checkpoint stays valid after a later stage rewrites the evidence it digested", async () => {
  const ctx = imageContext();
  try {
    await run(ctx, throughBuild(renderer()), false);
    const assembler = await ctx.evidenceStore.readCheckpoint("compiler-realization");
    assert.ok(assembler);
    const produced = assembler.outputEvidence.find((reference) => reference.kind === "assembly");
    const current = await ctx.evidenceStore.referenceFor("assembly");
    assert.ok(produced && current);
    assert.notEqual(produced.sha256, current.sha256, "site-build rewrote the assembly manifest");
    assert.equal(await ctx.evidenceStore.verifyReference(produced), true);
    assert.equal(await ctx.evidenceStore.verifyReference(current), true);
  } finally {
    cleanupContext(ctx);
  }
});

void test("WB-1: an edited live evidence file is still refused on resume", async () => {
  const ctx = imageContext();
  try {
    await run(ctx, throughBuild(renderer()), false);
    const current = await ctx.evidenceStore.referenceFor("assembly");
    assert.ok(current);
    const path = join(ctx.evidenceStore.rootDir, current.relative_path);
    const edited = JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
    edited.generatedAt = "2030-01-01T00:00:00.000Z";
    writeFileSync(path, JSON.stringify(edited, null, 2));
    assert.equal(
      await ctx.evidenceStore.verifyReference(current),
      false,
      "a snapshot never vouches for an edited live file",
    );
    freshProcess(ctx);
    await assert.rejects(
      run(ctx, [...throughBuild(renderer()), new ReleaseReceiptStage()], true),
      (error: unknown) =>
        error instanceof BuildError &&
        ["EVIDENCE_DIGEST_MISMATCH", "CHECKPOINT_INVALID"].includes(error.code),
    );
  } finally {
    cleanupContext(ctx);
  }
});

void test("WB-1: a tampered assembler context snapshot fails closed instead of running on an empty context", async () => {
  const ctx = imageContext();
  try {
    await run(ctx, throughBuild(renderer()), false);
    const path = join(
      ctx.evidenceStore.rootDir,
      "checkpoints",
      "compiler-realization.context.json",
    );
    const snapshot = JSON.parse(readFileSync(path, "utf-8")) as {
      context: { outputDir: string };
    };
    snapshot.context.outputDir = "/somewhere/else";
    writeFileSync(path, JSON.stringify(snapshot));
    freshProcess(ctx);
    await assert.rejects(
      run(ctx, [...throughBuild(renderer()), new ReleaseReceiptStage()], true),
      (error: unknown) => error instanceof BuildError && error.code === "CHECKPOINT_INVALID",
    );
  } finally {
    cleanupContext(ctx);
  }
});

void test("WB-1: a replaced client image on resume is a changed input and re-executes from assembly", async () => {
  const ctx = imageContext();
  try {
    await run(ctx, throughBuild(renderer()), false);
    const photo = ctx.domainSpec.assets?.providedImages?.[0]?.path as string;
    writeFileSync(photo, pngBytes("storefront-v2"));
    freshProcess(ctx);
    const runs = new Map<string, number>();
    await run(
      ctx,
      [...throughBuild(renderer()), new ReleaseReceiptStage()].map((stage) => counted(stage, runs)),
      true,
    );
    assert.equal(runs.get("compiler-realization"), 1, "the assembler re-ran on the new image");
    assert.equal(runs.get("site-build"), 1, "the build re-ran on the new assembly");
    // The refusal ended checkpoint reuse; the run is still the resume the
    // operator started, so sealed intelligence it bought stays reusable.
    assert.equal(ctx.resume, false, "checkpoint reuse ended at the refused stage");
    assert.equal(ctx.resumeIntent, true, "the run's resume intent survives the refusal");
    assert.ok(await ctx.evidenceStore.readReleaseReceipt());
  } finally {
    cleanupContext(ctx);
  }
});
