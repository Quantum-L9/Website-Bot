// L9_META: layer=stage, role=pre_deploy_blind_judge, status=active, version=3.0.0
//
// Pre-deploy blind judge. In modes that publish or deploy (publish-proof,
// end-to-end) the built candidate is judged blind against the client's
// current site (spec assets.sourceSite.url) BEFORE client-source-publish and
// vercel-deploy, through the same machinery as `npm run quality:judge`
// (src/validation/blind-judge.ts). The outcome is recorded as the
// blind_judge_vs_baseline readiness level, with the judge report as evidence.
//
// What the verdict does is set by the judge enforcement setting (ADR-0021,
// src/validation/judge-enforcement.ts):
//
//   advisory (default)  every verdict is recorded and the run continues.
//   blocking            PASS proceeds; FAIL, NOT_RUN and BLOCKED refuse
//                       publication (PRE_DEPLOY_JUDGE_BLOCKED).
//
// A client with no existing site (no assets.sourceSite.url) is judged against
// the kept aesthetic benchmark instead (ADR-0028, src/validation/
// aesthetic-benchmark.ts): it must beat the plain floor and hold against the
// bar. Until ADR-0028 such a build proceeded unjudged (Campaign 8 Q3).
//
// A NOT_RUN or BLOCKED level is never recorded as PASS, in either mode
// (L9-UNKNOWN-001, L9-ASSURANCE-001). The verdict is never re-asked.
//
// The judge's paid calls go through the build's budgeted LLM adapter (ctx.llm),
// so the build cap admits them like any other call.

import { relative, resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { ReadinessObservation } from "../pipeline/evidence/ReadinessLadder.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { TaskComplexity, TaskType } from "../services/llm.js";
import { judgeAgainstBenchmark } from "../validation/aesthetic-benchmark.js";
import {
  blindJudgeCritique,
  defaultJudgeDeps,
  type JudgeDeps,
  type JudgeReport,
  judgeSubjectOf,
  runJudge,
  type ViewportName,
} from "../validation/blind-judge.js";
import {
  DEPRECATED_BLIND_JUDGE_WAIVER_ENV,
  describeEnforcement,
  type JudgeEnforcement,
  judgeEnforcement,
} from "../validation/judge-enforcement.js";
import {
  critiquePath,
  emptyCritique,
  type JudgeCritique,
  specArtifact,
  writeCritique,
} from "../validation/judge-report.js";
import { normalizeRouteSlug } from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:pre-deploy-blind-judge");

/**
 * @deprecated The waiver now maps to advisory enforcement (ADR-0021); set
 * WEBSITE_BOT_JUDGE_ENFORCEMENT instead.
 */
export const BLIND_JUDGE_WAIVER_ENV = DEPRECATED_BLIND_JUDGE_WAIVER_ENV;
/** Routes judged per build: the home page first, then the spec's order. */
export const MAX_JUDGED_ROUTES = 3;
const VIEWPORTS: ViewportName[] = ["desktop_1440", "iphone_14"];

export type JudgeRunner = typeof runJudge;

/** What the judge observed, before enforcement is applied. */
interface Observed {
  observation: ReadinessObservation;
  report?: JudgeReport;
  buildDigest?: string;
}

export class PreDeployBlindJudgeStage implements Stage {
  name = "pre-deploy-blind-judge";
  version = "2.5.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["build" as const],
    outputs: (_ctx: BuildContext) => [],
    // The verdict is not persisted as checkpointable evidence; a resumed
    // build judges the candidate again rather than reusing an old verdict.
    resumable: false,
    externalMutation: false,
  };

  constructor(
    private readonly judge: JudgeRunner = runJudge,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly captureDeps: Pick<JudgeDeps, "capture"> = defaultJudgeDeps(process.env),
  ) {}

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      logger.info("[dry-run] Would judge the built candidate blind against the client's site");
      return;
    }
    const enforcement = judgeEnforcement(this.env);
    const observed = await this.observe(ctx);
    const effect =
      observed.observation.state === "PASS" || enforcement.mode === "advisory"
        ? "run_continued"
        : "publication_refused";
    const critique = this.critique(ctx, observed, enforcement, effect);
    writeCritique(critique);
    // The readiness level references the critique: every finding, with its
    // location and reason, can be read there without re-running the judge.
    const observation: ReadinessObservation = {
      ...observed.observation,
      evidence_ref: relative(process.cwd(), critique.disposition.written_to),
    };
    this.record(ctx, observation, enforcement);
    if (observation.state === "PASS") return;
    if (enforcement.mode === "advisory") {
      logger.warn(
        {
          state: observation.state,
          reason: observation.reason,
          report: observation.evidence_ref,
          enforcement: enforcement.mode,
          source: enforcement.source,
          ...(enforcement.deprecation ? { deprecation: enforcement.deprecation } : {}),
        },
        "Blind judge did not pass; advisory enforcement records the verdict and the run continues",
      );
      return;
    }
    if (observation.state === "FAIL")
      throw new BuildError(
        "PRE_DEPLOY_JUDGE_BLOCKED",
        `Blind judge ${ctx.domainSpec.assets?.sourceSite?.url?.trim() ? "preferred the client's current site" : "did not pass this build against the aesthetic benchmark"}; publication refused under blocking judge enforcement (report: ${observation.evidence_ref})`,
      );
    throw new BuildError(
      "PRE_DEPLOY_JUDGE_BLOCKED",
      `Blind judge is ${observation.state} (${observation.reason}); publication refused under blocking judge enforcement`,
    );
  }

  private record(
    ctx: BuildContext,
    observation: ReadinessObservation,
    enforcement: JudgeEnforcement,
  ): void {
    // The level keeps the judge's own state; the enforcement that applied to
    // it is part of the reason, never a change of state.
    const annotated =
      observation.state === "PASS"
        ? observation
        : {
            ...observation,
            reason: `${observation.reason ?? observation.state}; ${describeEnforcement(enforcement)}`,
          };
    ctx.readiness = {
      ...ctx.readiness,
      blind_judge_vs_baseline: annotated,
    };
  }

  /** The section 10a critique for what was observed (ADR-0021). */
  private critique(
    ctx: BuildContext,
    observed: Observed,
    enforcement: JudgeEnforcement,
    effect: JudgeCritique["disposition"]["effect"],
  ): JudgeCritique {
    const writtenTo = critiquePath(clientAssetRoot(ctx), "blind_judge");
    if (observed.report)
      return blindJudgeCritique(observed.report, {
        buildId: ctx.buildId,
        clientId: ctx.clientId,
        enforcement,
        writtenTo,
        effect,
        buildDigest: observed.buildDigest,
        env: this.env,
      });
    return emptyCritique({
      judge: "blind_judge",
      verdict: observed.observation.state === "NOT_RUN" ? "not_run" : "inconclusive",
      reason: observed.observation.reason ?? observed.observation.state,
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      enforcement,
      writtenTo,
      effect,
      artifacts: [specArtifact(ctx.domainSpec)],
      routes: judgedRoutes(ctx),
      viewports: VIEWPORTS,
    });
  }

  private judgeDeps(ctx: BuildContext): JudgeDeps {
    return {
      env: this.env,
      capture: this.captureDeps.capture,
      loadJudge: async () => ({
        judge: (instruction, userPrompt, images, _trial, expectedOutputTokens) =>
          ctx.llm.strategize(
            {
              type: TaskType.SCREENSHOT_ANALYSIS,
              complexity: TaskComplexity.HIGH,
              requiresSearch: false,
              description: "[pre-deploy-blind-judge] blind_pairwise",
              ...(expectedOutputTokens ? { expectedOutputTokens } : {}),
            },
            instruction,
            userPrompt,
            images,
          ),
      }),
    };
  }

  /** The verdict for a client with no site of its own yet: the kept benchmark (ADR-0028). */
  private async observeBenchmark(
    ctx: BuildContext,
    build: { distDir: string; distDigest: string },
  ): Promise<Observed> {
    const outDir = resolve(clientAssetRoot(ctx), "blind-judge", "benchmark");
    const { qualified, complete, reasons, reports, benchmark } = await judgeAgainstBenchmark(
      {
        dist: build.distDir,
        subject: judgeSubjectOf(ctx.domainSpec),
        pages: judgedRoutes(ctx),
        viewports: VIEWPORTS,
        trials: 3,
        runId: `${ctx.buildId}-pre-deploy`,
        clientId: ctx.clientId,
        outDir,
      },
      () => this.judgeDeps(ctx),
      this.judge,
    );
    // The critique is written from the comparison that decided: the one that was not won, or, for a
    // qualified build, the floor it beat. Holding against the bar is not the same as beating it.
    const report = qualified ? reports[0] : reports[reports.length - 1];
    const buildDigest = build.distDigest;
    if (qualified)
      return { observation: { state: "PASS", evidence_ref: outDir }, report, buildDigest };
    const status = report?.status ?? "BLOCKED";
    // Undecided evidence is blocked, never a fail or a pass.
    const state = complete
      ? status === "INCONCLUSIVE"
        ? "BLOCKED"
        : "FAIL"
      : status === "NOT_RUN"
        ? "NOT_RUN"
        : "BLOCKED";
    return {
      observation: {
        state,
        evidence_ref: null,
        reason: `aesthetic benchmark ${benchmark.version}: ${reasons.join("; ")}`,
      },
      report,
      buildDigest,
    };
  }

  /** Run the judge and turn its report into a readiness observation. */
  private async observe(ctx: BuildContext): Promise<Observed> {
    const baseline = ctx.domainSpec.assets?.sourceSite?.url?.trim();
    const build = await ctx.evidenceStore.readBuild();
    if (!build)
      return {
        observation: {
          state: "BLOCKED",
          evidence_ref: null,
          reason: "no persisted build evidence to judge",
        },
      };
    const reportPath = resolve(clientAssetRoot(ctx), "blind-judge", "report.json");
    let report: JudgeReport;
    try {
      if (!baseline) return await this.observeBenchmark(ctx, build.value);
      report = await this.judge(
        {
          candidate: { dist: build.value.distDir },
          baseline: { url: baseline },
          pages: judgedRoutes(ctx),
          viewports: VIEWPORTS,
          trials: 3,
          runId: `${ctx.buildId}-pre-deploy`,
          clientId: ctx.clientId,
          reportPath,
        },
        this.judgeDeps(ctx),
      );
    } catch (error) {
      // A budget refusal is the build's own decision, not a judge outcome.
      if (error instanceof BuildError) throw error;
      return {
        observation: {
          state: "BLOCKED",
          evidence_ref: null,
          reason: `judge failed to run: ${error instanceof Error ? error.message : String(error)}`,
        },
      };
    }
    const buildDigest = build.value.distDigest;
    const evidence_ref = relative(process.cwd(), reportPath);
    const summary = `candidate ${report.aggregate.candidate_wins}/${report.aggregate.decisive} decisive trials; Wilson LB ${report.aggregate.wilson_lower_bound ?? "n/a"}`;
    if (report.status === "PASS")
      return { observation: { state: "PASS", evidence_ref }, report, buildDigest };
    if (report.status === "FAIL")
      return {
        observation: {
          state: "FAIL",
          evidence_ref,
          reason: `${report.reasons.join(", ")}; ${summary}`,
        },
        report,
        buildDigest,
      };
    const cause = report.reasons.join(", ") || report.status;
    const firstError = report.errors[0];
    return {
      observation: {
        // An all-tie run concluded nothing: blocked, never a fail or a pass.
        state: report.status === "INCONCLUSIVE" ? "BLOCKED" : report.status,
        evidence_ref: null,
        reason: firstError ? `${cause}: ${firstError}` : cause,
      },
      report,
      buildDigest,
    };
  }
}

/** The routes the judge sees: home first, then the spec's order, capped. */
export function judgedRoutes(ctx: Pick<BuildContext, "domainSpec">): string[] {
  const slugs = ctx.domainSpec.routes.map((route) => normalizeRouteSlug(route.slug));
  const ordered = slugs.includes("/") ? ["/", ...slugs.filter((slug) => slug !== "/")] : slugs;
  return [...new Set(ordered)].slice(0, MAX_JUDGED_ROUTES);
}
