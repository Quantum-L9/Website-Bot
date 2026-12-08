// L9_META: layer=stage, role=pre_deploy_visual_qa, status=active, version=1.0.0
//
// Visual QA of the LOCAL build before anything is published (ADR-0021 section
// 4): dist/ is served on loopback and judged in-process by the verifier
// (scripts/verify-visual-qa.mjs), every evaluator call going through the
// build's budgeted adapter (ctx.llm), so findings exist before anything is
// live. The verdict, critique and enforcement handling are shared with the
// post-deploy VisualQAStage (src/stages/VisualQAStage.ts), which then only
// checks reachability.
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { judgeEnforcement } from "../validation/judge-enforcement.js";
import { StaticDistServer } from "../validation/rendered-site.js";
import {
  assessVisualQaReport,
  loadVerifier,
  recordVisualQaEvidence,
  routesOf,
  settle,
  settleWithoutReport,
  VISUAL_QA_VIEWPORTS,
  type VisualQaRun,
  type VisualQaVerifierModule,
} from "./VisualQAStage.js";

const logger = createModuleLogger("stage:pre-deploy-visual-qa");

/**
 * Visual QA of the local build before publish: dist/ is served on loopback
 * and judged in-process, through the build's budgeted adapter.
 */
export class PreDeployVisualQAStage implements Stage {
  name = "pre-deploy-visual-qa";
  version = "1.3.1";
  evidence = {
    inputs: (_ctx: BuildContext) => ["build" as const],
    outputs: (_ctx: BuildContext) => [],
    // Not checkpointed: a resumed build evaluates the candidate again.
    resumable: false,
    externalMutation: false,
  };

  constructor(
    private readonly verifier: () => Promise<VisualQaVerifierModule> = () => loadVerifier(),
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly newRunId: () => string = randomUUID,
  ) {}

  async run(ctx: BuildContext): Promise<void> {
    ctx.visualQaPassed = false;
    if (ctx.dryRun) {
      ctx.qualityEvidence.visualQa = "skipped";
      logger.info("[dry-run] Would run visual QA on the local build");
      return;
    }
    const enforcement = judgeEnforcement(this.env);
    const build = await ctx.evidenceStore.readBuild();
    if (!build) {
      settleWithoutReport(ctx, enforcement, "not_run", "no persisted build evidence to evaluate");
      return;
    }
    const verifier = await this.verifier();
    const pages = routesOf(ctx);
    const viewports = verifier.VIEWPORTS.filter((viewport) =>
      VISUAL_QA_VIEWPORTS.includes(viewport.name),
    );
    const runId = `pre-deploy-${this.newRunId()}`;
    const reportPath = resolve(clientAssetRoot(ctx), "visual-qa", runId, "report.json");
    // A budget refusal is the build's own decision, never a visual QA verdict.
    let budgetRefusal: BuildError | undefined;
    const server = await new StaticDistServer().start(build.value.distDir);
    let report: unknown;
    try {
      report = await verifier.runVisualQa(
        { url: server.baseUrl, pages, viewports, runId, reportPath, clientId: ctx.clientId },
        {
          ...verifier.defaultDeps(this.env),
          loadEvaluator: async () => ({
            validateLayout: async (shots: string[], context: string) => {
              try {
                return await ctx.llm.validateLayout(shots, context);
              } catch (error) {
                if (error instanceof BuildError && error.code === "BUDGET_EXCEEDED")
                  budgetRefusal = error;
                throw error;
              }
            },
          }),
        },
      );
    } finally {
      await server.close().catch(() => undefined);
    }
    const run: VisualQaRun = {
      runId,
      url: server.baseUrl,
      pages,
      viewports: viewports.map((viewport) => viewport.name),
      reportPath,
      exitedZero: (report as { status?: unknown })?.status === "PASS",
    };
    const assessed = { report, run, ...assessVisualQaReport(report, run) };
    const target = { label: `local build ${build.value.distDir}`, digest: build.value.distDigest };
    await recordVisualQaEvidence(ctx, report, run, target.label);
    if (budgetRefusal) {
      // The build's cap stopped the judge mid-run. The evaluations already made
      // are still recorded in the critique before the budget failure is raised;
      // the budget, not a verdict, is the cause the run stops for.
      try {
        settle(ctx, assessed, enforcement, target, { runStopping: true });
      } catch (error) {
        logger.warn(
          { error: error instanceof Error ? error.message : String(error) },
          "Visual QA critique could not settle before the budget refusal",
        );
      }
      throw budgetRefusal;
    }
    settle(ctx, assessed, enforcement, target);
  }
}
