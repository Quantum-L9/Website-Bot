// L9_META: layer=test, role=posthog_realization_record, status=active, version=1.0.0
//
// Analytics edits the compiled layout. PostHogSnippetStage records that edit in the realization
// evidence (M-02), so the real release receipt and finalizer accept it, and still refuse every
// layout byte that was changed by anything else.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { recordToReference } from "../../src/pipeline/evidence/EvidenceReference.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { PostHogSnippetStage } from "../../src/stages/PostHogSnippetStage.js";
import { ReleaseReceiptFinalizerStage } from "../../src/stages/ReleaseReceiptFinalizerStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import { refreshAssemblyManifest } from "../../src/validation/validate-generated-site.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import {
  cleanupContext,
  fixtureBuildProof,
  fixtureContext,
  persistFixtureDeploymentEvidence,
  persistFixturePublicationEvidence,
  withEnv,
} from "../helpers/siteFactoryFixture.js";

const LAYOUT = "src/layouts/BaseLayout.astro";
const NOW = () => new Date("2026-07-20T00:00:03.000Z");

async function realizedContext(): Promise<BuildContext> {
  const ctx = fixtureContext();
  ctx.mode = "end-to-end";
  ctx.evidenceStore = new FileEvidenceStore({
    rootDir: ctx.evidenceStore.rootDir,
    clientId: ctx.clientId,
    buildId: ctx.buildId,
    mode: "end-to-end",
    now: NOW,
  });
  ctx.evidenceIndex = await ctx.evidenceStore.initialize();
  await realizeCompilerPathFixture(ctx);
  return ctx;
}

const inject = async (ctx: BuildContext, key = "fixture-public-project-key") =>
  withEnv(
    {
      PUBLIC_POSTHOG_KEY: key,
      POSTHOG_KEY: undefined,
      POSTHOG_HOST: "https://us.i.posthog.com",
    },
    () => new PostHogSnippetStage().run(ctx),
  );

/** What SiteBuildStage, publication and deployment record about the tree as it now is. */
async function release(ctx: BuildContext): Promise<void> {
  const before = (await ctx.evidenceStore.readAssembly())?.value;
  assert.ok(before);
  const assembly = refreshAssemblyManifest(
    ctx.outputDir,
    ctx.buildId,
    ctx.clientId,
    before.generatorVersion,
    ctx.domainSpec.routes,
    before.templateVersion,
    before.templateDigest,
  );
  const record = await ctx.evidenceStore.writeAssembly({ ...before, ...assembly });
  await ctx.evidenceStore.writeBuild(fixtureBuildProof(ctx, record.sha256, assembly.sourceDigest));
  await persistFixturePublicationEvidence(ctx);
  await persistFixtureDeploymentEvidence(ctx);
  await new ReleaseReceiptStage(NOW).run(ctx);
  ctx.qualityEvidence.visualQa = "passed";
  ctx.visualQaPassed = true;
  await new ReleaseReceiptFinalizerStage().run(ctx);
}

const realization = async (ctx: BuildContext) => {
  const stored = await ctx.evidenceStore.readRealization();
  assert.ok(stored);
  return stored;
};

const layoutOf = (ctx: BuildContext) => readFileSync(join(ctx.outputDir, LAYOUT), "utf-8");
const identityMismatch = (error: unknown) =>
  error instanceof BuildError && error.code === "EVIDENCE_IDENTITY_MISMATCH";

void test("a release with analytics finalizes: the layout edit is a recorded transformation", async () => {
  const ctx = await realizedContext();
  try {
    const before = await realization(ctx);
    await inject(ctx);
    const { value } = await realization(ctx);
    const [step] = value.post_realization_transformations;
    assert.equal(value.post_realization_transformations.length, 1);
    assert.equal(step?.id, "M-02");
    assert.equal(step?.stage, "posthog-snippet");
    assert.equal(step?.path, LAYOUT);
    assert.equal(
      step?.pre_digest,
      before.value.output_files.find((file) => file.path === LAYOUT)?.digest,
    );
    assert.notEqual(step?.post_digest, step?.pre_digest);
    // What the compiler produced is untouched, and its own revision stays provable: the
    // compiler-realization checkpoint names it, and a resume verifies that reference.
    assert.deepEqual(
      { ...value, post_realization_transformations: [] },
      before.value,
      "only the transformation list changed",
    );
    assert.equal(await ctx.evidenceStore.verifyReference(recordToReference(before.record)), true);

    await release(ctx);
    const receipt = (await ctx.evidenceStore.readReleaseReceipt())?.value;
    assert.equal(receipt?.status, "succeeded");
    assert.equal(receipt?.correlation.all_required_identities_match, true);
  } finally {
    cleanupContext(ctx);
  }
});

void test("a further unrecorded edit of the layout still refuses the release", async () => {
  const ctx = await realizedContext();
  try {
    await inject(ctx);
    writeFileSync(join(ctx.outputDir, LAYOUT), `${layoutOf(ctx)}<!-- a later edit -->\n`);
    await assert.rejects(() => release(ctx), identityMismatch);
    assert.equal((await ctx.evidenceStore.readReleaseReceipt())?.value.status, "partial");
  } finally {
    cleanupContext(ctx);
  }
});

void test("a layout changed before the stage is refused, not recorded as its input", async () => {
  const ctx = await realizedContext();
  try {
    const foreign = `${layoutOf(ctx)}<!-- an earlier edit -->\n`;
    writeFileSync(join(ctx.outputDir, LAYOUT), foreign);
    await assert.rejects(() => inject(ctx), identityMismatch);
    assert.equal(layoutOf(ctx), foreign, "the layout is left as it was found");
    assert.deepEqual((await realization(ctx)).value.post_realization_transformations, []);
  } finally {
    cleanupContext(ctx);
  }
});

void test("a re-run converges: same record, one step, and an interrupted or older edit is taken over", async () => {
  const ctx = await realizedContext();
  try {
    const realized = layoutOf(ctx);
    await inject(ctx);
    const injected = layoutOf(ctx);
    const first = await realization(ctx);
    await inject(ctx);
    assert.equal(layoutOf(ctx), injected);
    assert.equal((await realization(ctx)).record.sha256, first.record.sha256, "nothing rewritten");

    // Interrupted between the record and the layout write.
    writeFileSync(join(ctx.outputDir, LAYOUT), realized);
    await inject(ctx);
    assert.equal(layoutOf(ctx), injected);
    assert.equal((await realization(ctx)).record.sha256, first.record.sha256);

    // Injected but never recorded, as the previous version of this stage left it.
    await ctx.evidenceStore.writeRealization({
      ...first.value,
      post_realization_transformations: [],
    });
    await inject(ctx);
    assert.equal((await realization(ctx)).value.post_realization_transformations.length, 1);

    // A changed key replaces the edit and its one record.
    await inject(ctx, "fixture-other-project-key");
    assert.equal(layoutOf(ctx).match(/L9:POSTHOG:INJECTED/g)?.length, 1);
    assert.match(layoutOf(ctx), /data-posthog-key="fixture-other-project-key"/);
    const { value } = await realization(ctx);
    assert.equal(value.post_realization_transformations.length, 1);
    assert.notEqual(
      value.post_realization_transformations[0]?.post_digest,
      first.value.post_realization_transformations[0]?.post_digest,
    );
    await release(ctx);
    assert.equal((await ctx.evidenceStore.readReleaseReceipt())?.value.status, "succeeded");
  } finally {
    cleanupContext(ctx);
  }
});
