// L9_META: layer=stage, role=release_receipt_finalizer, stage_index=15, status=active, version=1.2.0

import { existsSync } from "node:fs";
import { relative } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { QualificationRecord } from "../pipeline/evidence/Qualification.js";
import { buildReadinessLadder } from "../pipeline/evidence/ReadinessLadder.js";
import { isCompilerRealizedGenerator } from "../pipeline/evidence/RealizationEvidence.js";
import type { ReleaseReceipt } from "../pipeline/evidence/ReleaseReceipt.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { judgeEnforcement } from "../validation/judge-enforcement.js";
import { critiquePath } from "../validation/judge-report.js";

const logger = createModuleLogger("stage:release-receipt-finalizer");

export class ReleaseReceiptFinalizerStage implements Stage {
  name = "release-receipt-finalizer";
  version = "1.7.0";
  evidence = {
    inputs: (_ctx: BuildContext) => [
      "assembly" as const,
      "build" as const,
      "publication" as const,
      "deployment" as const,
      "release" as const,
    ],
    outputs: (_ctx: BuildContext) => ["release" as const],
    resumable: true,
    externalMutation: false,
  };

  async run(ctx: BuildContext): Promise<void> {
    const bundle = await ctx.evidenceStore.loadValidatedReleaseBundle({
      requireMode: "end-to-end",
    });
    const receipt = bundle.releaseReceipt;
    // C11 L6 6c (I01): a compiler-realized source cannot be released without the reference to the
    // compiler run that produced it, and that reference must still verify.
    const assembly = await ctx.evidenceStore.readAssembly();
    if (isCompilerRealizedGenerator(assembly?.value.generatorVersion)) {
      const reference = receipt.evidence.realization;
      if (!reference || !(await ctx.evidenceStore.verifyReference(reference)))
        throw new BuildError(
          "RELEASE_EVIDENCE_INCOMPLETE",
          "Release cannot finalize a compiler-realized source without verified realization evidence",
        );
    }
    // ADR-0021: under advisory judge enforcement a non-production run records
    // the visual QA verdict as it is; blocking enforcement or production still
    // requires it to have passed.
    const enforcement = judgeEnforcement().mode;
    // The deployment's own evidence says where it went; without it, production.
    const deployment = await ctx.evidenceStore.readDeployment();
    const target = deployment?.value.target ?? "production";
    const production = target === "production";
    const visualQaReport = critiquePath(clientAssetRoot(ctx), "visual_qa");
    if (ctx.qualityEvidence.visualQa !== "passed" && (enforcement === "blocking" || production)) {
      throw new BuildError(
        "RELEASE_EVIDENCE_INCOMPLETE",
        `Release cannot finalize because visual QA is ${ctx.qualityEvidence.visualQa} (judge enforcement ${enforcement}${production ? ", production" : ""})`,
      );
    }
    const lead = receipt.lead_capture;
    if (lead?.cta_rendered && lead.status !== "verified") {
      throw new BuildError(
        "RELEASE_EVIDENCE_INCOMPLETE",
        `Release cannot finalize because the site renders a live lead form whose endpoint is ${lead.status}`,
      );
    }
    // Campaign 15 L6: a release carries its qualification (qualificationRefusals).
    const refusals = qualificationRefusals(receipt.qualification, production);
    if (refusals.length)
      throw new BuildError(
        "RELEASE_EVIDENCE_INCOMPLETE",
        `Release cannot finalize: ${refusals.join("; ")}`,
        false,
        { reasons: refusals },
      );
    if (!receipt.correlation.all_required_identities_match) {
      throw new BuildError(
        "EVIDENCE_IDENTITY_MISMATCH",
        "Release cannot finalize because evidence identities do not match",
      );
    }

    const finalized: ReleaseReceipt = {
      ...receipt,
      status: "succeeded",
      missing_gates: [],
      qa: {
        seo_baseline: ctx.qualityEvidence.seoBaseline,
        visual_qa: ctx.qualityEvidence.visualQa,
        judge_enforcement: enforcement,
        deployment_target: target,
        ...(existsSync(visualQaReport)
          ? { visual_qa_report: relative(process.cwd(), visualQaReport) }
          : {}),
      },
      // Re-recorded: stages after the receipt (visual QA) may have observed levels.
      readiness: buildReadinessLadder(ctx.readiness),
      finalized_at: new Date().toISOString(),
    };
    await ctx.evidenceStore.writeReleaseReceipt(finalized);
    ctx.releaseReceipt = finalized;
    await ctx.evidenceStore.loadValidatedReleaseBundle({
      requireStatus: "succeeded",
      requireMode: "end-to-end",
    });
    logger.info(
      { receiptId: finalized.receipt_id, qa: finalized.qa },
      "Release receipt finalized and chain revalidated",
    );
  }
}

/**
 * Campaign 15 L6: why a release may not finalize on its qualification record. Every release needs a
 * record bound to its dist, and a blocking performance breach refuses at any target. Production
 * also needs every component measured on these bytes and passed, a deployment probe included,
 * except an advisory performance breach, which ADR-0025 records without refusing.
 */
export function qualificationRefusals(
  qualification: QualificationRecord | undefined,
  production: boolean,
): string[] {
  if (!qualification) return ["no qualification record bound to its dist"];
  const performance = qualification.performance;
  if (performance.status !== "MISSING" && performance.refuses_release)
    return [`performance budgets ${performance.status} under blocking enforcement`];
  const accessibility = qualification.accessibility;
  const audited = accessibility && accessibility.status !== "MISSING" ? accessibility : undefined;
  if (audited?.refuses_release)
    return [`accessibility audit ${audited.status} under blocking enforcement`];
  if (!production) return [];
  const advisory =
    performance.status !== "MISSING" && performance.enforcement === "advisory"
      ? `performance: ${performance.status} (advisory)`
      : undefined;
  // What the audit of this release's own dist found, when its enforcement does not refuse it, is
  // recorded and refuses nothing. An audit of other bytes is not evidence and still refuses.
  const recordedOnly = audited?.dist_matches ? "accessibility:" : undefined;
  const refusals = qualification.reasons.filter(
    (reason) =>
      reason !== advisory && !(recordedOnly !== undefined && reason.startsWith(recordedOnly)),
  );
  if (!qualification.deployment_probe) refusals.push("deployment probe: absent");
  return refusals.map((reason) => `production release is not qualified: ${reason}`);
}
