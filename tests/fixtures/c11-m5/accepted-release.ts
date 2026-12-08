// L9_META: layer=test, role=c11_m5_accepted_release, status=active, version=1.1.0
//
// Campaign 11 M5-WIT. An ACCEPTED compiler-realized release, produced by the existing stages
// only: CompilerRealizationStage (L6 6c, at its ProcessRunner seam), the factory's fixture build,
// publication and preview deployment evidence, ReleaseReceiptStage, then
// ReleaseReceiptFinalizerStage after a passed visual QA. Nothing here restores or regenerates;
// the rollback witnesses read this release through src/realization/rollback.ts.

import type { BuildContext } from "../../../src/pipeline/BuildContext.js";
import { FileEvidenceStore } from "../../../src/pipeline/evidence/FileEvidenceStore.js";
import { ReleaseReceiptFinalizerStage } from "../../../src/stages/ReleaseReceiptFinalizerStage.js";
import { ReleaseReceiptStage } from "../../../src/stages/ReleaseReceiptStage.js";
import {
  cleanupContext,
  fixtureBuildProof,
  fixtureDeploymentEvidence,
  fixturePublicationEvidence,
} from "../../helpers/siteFactoryFixture.js";
import { qapContext, realStage } from "../c11-enforcement/compiler.js";

const AT = () => new Date("2026-12-08T00:00:00.000Z");

export interface AcceptedRelease {
  ctx: BuildContext;
  dispose: () => void;
}

/** Switch the context to a file-backed end-to-end evidence store (finalization requires it). */
async function useEndToEndStore(ctx: BuildContext): Promise<void> {
  const { rootDir } = ctx.evidenceStore;
  const { clientId, buildId } = ctx;
  ctx.mode = "end-to-end";
  ctx.evidenceStore = new FileEvidenceStore({
    rootDir,
    clientId,
    buildId,
    mode: ctx.mode,
    now: AT,
  });
  ctx.evidenceIndex = await ctx.evidenceStore.initialize();
}

/** Record build, publication and preview deployment evidence chained to the realized assembly. */
async function recordDelivery(ctx: BuildContext): Promise<void> {
  const store = ctx.evidenceStore;
  const assembly = await store.readAssembly();
  if (!assembly) throw new Error("the compiler stage wrote no assembly evidence");
  const build = fixtureBuildProof(ctx, assembly.record.sha256, assembly.value.sourceDigest);
  const publication = fixturePublicationEvidence(
    ctx,
    build,
    (await store.writeBuild(build)).sha256,
  );
  const deployment = fixtureDeploymentEvidence(
    ctx,
    publication,
    (await store.writePublication(publication)).sha256,
  );
  await store.writeDeployment({ ...deployment, target: "preview" });
}

/** Receipt, then finalize after visual QA passed: the release is accepted. */
async function accept(ctx: BuildContext): Promise<void> {
  await new ReleaseReceiptStage(AT).run(ctx);
  ctx.qualityEvidence.visualQa = "passed";
  ctx.visualQaPassed = true;
  await new ReleaseReceiptFinalizerStage().run(ctx);
}

/** Realize, build, publish, deploy (preview), receipt and finalize one compiler-path release. */
export async function acceptedRelease(): Promise<AcceptedRelease> {
  const ctx = qapContext();
  const compiler = realStage();
  const dispose = () => {
    compiler.dispose();
    cleanupContext(ctx);
  };
  try {
    await useEndToEndStore(ctx);
    await compiler.stage.run(ctx);
    await recordDelivery(ctx);
    await accept(ctx);
    return { ctx, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
