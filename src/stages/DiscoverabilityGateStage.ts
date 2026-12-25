// L9_META: layer=stage, role=discoverability_gate, status=active, version=1.0.0
//
// Campaign 10: discoverability is a mandatory product acceptance obligation.
// This stage is the single enforcement seam. It runs on the built dist/ of the
// exact source that is about to be published, after rendered validation and
// before the first stage that leaves the process, in every mode that publishes
// or deploys. It judges the built bytes against the check contract and the
// site spec derived from the DomainSpec, never the presence of source files.
// Any FAIL or NOT_RUN is DISCOVERABILITY_FAILED: nothing is published.

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { siteSpecFromDomainSpec } from "../discoverability/site-spec.js";
import { directorySource } from "../discoverability/source.js";
import {
  type DiscoverabilityReport,
  failedRows,
  validateDiscoverability,
} from "../discoverability/validate.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { Stage } from "../pipeline/PipelineRunner.js";

const logger = createModuleLogger("stage:discoverability-gate");

export const DISCOVERABILITY_GATE_STAGE = "discoverability-gate";
export const DISCOVERABILITY_REPORT_FILE = "discoverability-report.json";

export class DiscoverabilityGateStage implements Stage {
  name = "discoverability-gate";
  version = "1.10.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["build" as const],
    outputs: (_ctx: BuildContext) => [],
    resumable: false,
    externalMutation: false,
  };

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      logger.info("[dry-run] Would validate discoverability of the built site");
      return;
    }
    const build = await ctx.evidenceStore.readBuild();
    if (!build)
      throw new BuildError(
        "EVIDENCE_ARTIFACT_MISSING",
        "discoverability-gate requires persisted build evidence",
      );
    let report: DiscoverabilityReport;
    try {
      report = await validateDiscoverability(
        directorySource(build.value.distDir),
        siteSpecFromDomainSpec(ctx.domainSpec),
      );
    } catch (error) {
      throw new BuildError(
        "DISCOVERABILITY_FAILED",
        `discoverability could not be validated: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const reportPath = resolve(ctx.evidenceStore.rootDir, DISCOVERABILITY_REPORT_FILE);
    mkdirSync(ctx.evidenceStore.rootDir, { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    if (report.status !== "PASS") {
      const failures = failedRows(report);
      throw new BuildError(
        "DISCOVERABILITY_FAILED",
        `${failures.length} discoverability check(s) did not pass (report: ${reportPath}): ${failures.slice(0, 10).join("; ")}`,
        false,
        { reportPath, failures },
      );
    }
    logger.info(
      { reportPath, checks: report.checks.length },
      "Discoverability gate passed on the built site",
    );
  }
}
