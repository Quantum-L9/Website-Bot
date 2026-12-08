// L9_META: layer=test, role=c11_m5_accepted_release, status=active, version=1.0.0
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

/** Realize, build, publish, deploy (preview), receipt and finalize one compiler-path release. */
export async function acceptedRelease(): Promise<AcceptedRelease> {
  const ctx = qapContext();
  const { stage, dispose: disposeCompiler } = realStage();
  const dispose = () => {
    disposeCompiler();
    cleanupContext(ctx);
  };
  try {
    ctx.mode = "end-to-end";
    ctx.evidenceStore = new FileEvidenceStore({
      rootDir: ctx.evidenceStore.rootDir,
      clientId: ctx.clientId,
      buildId: ctx.buildId,
      mode: "end-to-end",
      now: AT,
    });
    ctx.evidenceIndex = await ctx.evidenceStore.initialize();
    await stage.run(ctx);
    const assembly = await ctx.evidenceStore.readAssembly();
    if (!assembly) throw new Error("the compiler stage wrote no assembly evidence");
    const build = fixtureBuildProof(ctx, assembly.record.sha256, assembly.value.sourceDigest);
    const buildRecord = await ctx.evidenceStore.writeBuild(build);
    const publication = fixturePublicationEvidence(ctx, build, buildRecord.sha256);
    const publicationRecord = await ctx.evidenceStore.writePublication(publication);
    await ctx.evidenceStore.writeDeployment({
      ...fixtureDeploymentEvidence(ctx, publication, publicationRecord.sha256),
      target: "preview",
    });
    await new ReleaseReceiptStage(AT).run(ctx);
    ctx.qualityEvidence.visualQa = "passed";
    ctx.visualQaPassed = true;
    await new ReleaseReceiptFinalizerStage().run(ctx);
    return { ctx, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
