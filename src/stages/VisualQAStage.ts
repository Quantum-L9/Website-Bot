// L9_META: layer=stage, role=visual_qa, stage_index=13, status=active, version=4.0.0
//
// Deployed-site visual QA. The verifier script captures every spec route at
// every required viewport and has the vision evaluator judge each screenshot;
// this stage then re-verifies the structured report it wrote for this run.
// PASS requires a current, complete, conclusive report, never a zero exit or
// the absence of a marker string. Local dist/ rendering stays with
// RenderedSiteValidationStage; nothing here re-renders or re-checks the build.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { DEEPSEEK_DEFAULT_VISION_MODEL } from "../services/llm.js";
import { judgeEnforcement } from "../validation/judge-enforcement.js";
import {
  critiquePath,
  disagreements,
  emptyCritique,
  excerpt,
  JUDGE_CRITIQUE_SCHEMA,
  type JudgeCritique,
  type JudgeFinding,
  type JudgeVerdict,
  sha256File,
  specArtifact,
  type TrialVerdict,
  toFinding,
  writeCritique,
} from "../validation/judge-report.js";
import { normalizeRouteSlug } from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:visual-qa");
const QA_SCRIPT = "scripts/verify-visual-qa.mjs";
export const VISUAL_QA_REPORT_SCHEMA = "website-bot.visual-qa-report/v1";
/** Every viewport the verifier knows; full coverage is required. */
export const VISUAL_QA_VIEWPORTS: readonly string[] = [
  "desktop_1920",
  "desktop_1440",
  "ipad",
  "iphone_14",
  "pixel_7",
];
const MIN_TIMEOUT_MS = 120_000;
// Per route x viewport the verifier runs serially: navigation (its 45s
// timeout), a full-page screenshot, then one evaluator call bounded by the
// adapter's LLM_PROVIDER_TIMEOUT_MS (default 60s, no retries).
const NAVIGATION_TIMEOUT_MS = 45_000;
const SCREENSHOT_ALLOWANCE_MS = 5_000;
const DEFAULT_PROVIDER_TIMEOUT_MS = 60_000;

function verifierTimeoutMs(pairs: number): number {
  const configured = Number(process.env.LLM_PROVIDER_TIMEOUT_MS);
  const provider =
    Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_PROVIDER_TIMEOUT_MS;
  return MIN_TIMEOUT_MS + pairs * (NAVIGATION_TIMEOUT_MS + SCREENSHOT_ALLOWANCE_MS + provider);
}

/** Injectable seam over `execFileSync` for the QA verifier subprocess (deterministic unit tests). */
export type VisualQaExec = (
  command: string,
  args: string[],
  options: { encoding: "utf-8"; timeout: number; stdio: "pipe" },
) => string;

interface ReportCapture {
  page?: unknown;
  viewport?: unknown;
  url?: unknown;
  final_url?: unknown;
  http_status?: unknown;
  status?: unknown;
  screenshot?: { path?: unknown; sha256?: unknown } | null;
}

interface ReportEvaluation {
  page?: unknown;
  viewport?: unknown;
  verdict?: unknown;
  analysis?: unknown;
  error?: unknown;
}

interface VisualQaReport {
  schema?: unknown;
  prompt_version?: unknown;
  errors?: unknown;
  run_id?: unknown;
  status?: unknown;
  reasons?: unknown;
  target_url?: unknown;
  requested?: { pages?: unknown; viewports?: unknown };
  captures?: unknown;
  evaluations?: unknown;
}

/** The exact invocation a report must answer for. */
export interface VisualQaRun {
  runId: string;
  url: string;
  pages: readonly string[];
  viewports: readonly string[];
  reportPath: string;
  exitedZero: boolean;
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

/** Problems with the report's identity, request and overall verdict. */
function headerProblems(report: VisualQaReport, run: VisualQaRun): string[] {
  const problems: string[] = [];
  if (report.schema !== VISUAL_QA_REPORT_SCHEMA) problems.push("unknown report schema");
  if (report.run_id !== run.runId) problems.push("report belongs to a different run");
  if (report.target_url !== run.url) problems.push("report targets a different URL");
  if (JSON.stringify(report.requested?.pages) !== JSON.stringify(run.pages))
    problems.push("report covers different routes");
  if (JSON.stringify(report.requested?.viewports) !== JSON.stringify(run.viewports))
    problems.push("report covers different viewports");
  if (report.status !== "PASS") problems.push(`verifier status ${String(report.status)}`);
  if (!Array.isArray(report.reasons) || report.reasons.length > 0)
    problems.push(`verifier reasons ${JSON.stringify(report.reasons ?? null)}`);
  if (!run.exitedZero) problems.push("verifier exited non-zero");
  return problems;
}

/** The screenshot must exist inside this run's directory with the recorded digest. */
function screenshotProblem(capture: ReportCapture, runDir: string): string | undefined {
  const shot = capture.screenshot;
  const path = typeof shot?.path === "string" ? resolve(shot.path) : undefined;
  if (capture.status !== "captured" || !path) return "no screenshot";
  if (relative(runDir, path).startsWith("..")) return "screenshot outside this run";
  // Read once: the emptiness check and the digest describe the same bytes.
  let data: Buffer;
  try {
    data = readFileSync(path);
  } catch {
    return "screenshot missing on disk";
  }
  if (data.length === 0) return "screenshot missing on disk";
  if (createHash("sha256").update(data).digest("hex") !== shot?.sha256)
    return "screenshot digest mismatch";
  return undefined;
}

/** Exactly one 2xx capture of the right URL with a bound screenshot. */
function captureProblems(
  captures: ReportCapture[],
  pageUrl: string,
  page: string,
  viewport: string,
  runDir: string,
): string[] {
  const matches = captures.filter(
    (capture) => capture?.page === page && capture?.viewport === viewport,
  );
  const capture = matches[0];
  if (matches.length !== 1 || !capture) return [`${matches.length} captures`];
  const problems: string[] = [];
  const status = capture.http_status;
  if (capture.url !== pageUrl) problems.push("captured another URL");
  // The browser must have ended on this route, not been redirected elsewhere
  // (only a trailing-slash canonical form is the same route).
  const canonical = pageUrl.endsWith("/") ? pageUrl.slice(0, -1) : `${pageUrl}/`;
  if (capture.final_url !== pageUrl && capture.final_url !== canonical)
    problems.push(`landed on ${String(capture.final_url)}`);
  if (typeof status !== "number" || status < 200 || status > 299)
    problems.push(`HTTP ${String(status)}`);
  const shot = screenshotProblem(capture, runDir);
  if (shot) problems.push(shot);
  return problems;
}

/** Exactly one conclusive, non-critical evaluator verdict. */
function verdictProblem(
  evaluations: ReportEvaluation[],
  page: string,
  viewport: string,
): string | undefined {
  const verdicts = evaluations.filter(
    (evaluation) => evaluation?.page === page && evaluation?.viewport === viewport,
  );
  if (verdicts.length === 1 && verdicts[0]?.verdict === "ok") return undefined;
  const seen = verdicts.map((evaluation) => String(evaluation?.verdict)).join(",");
  return `evaluator verdict ${seen || "missing"}`;
}

/**
 * Judge one verifier report against the run that requested it. `problems` is
 * empty only for a PASS; `critical` is true when the evaluator reported a
 * critical defect and `major` when it reported a major one (both fail the
 * gate). The report's own status is necessary, never sufficient.
 */
export function assessVisualQaReport(
  raw: unknown,
  run: VisualQaRun,
): { problems: string[]; critical: boolean; major: boolean } {
  if (!raw || typeof raw !== "object")
    return { problems: ["report is not an object"], critical: false, major: false };
  const report = raw as VisualQaReport;
  const captures = Array.isArray(report.captures) ? (report.captures as ReportCapture[]) : [];
  const evaluations = Array.isArray(report.evaluations)
    ? (report.evaluations as ReportEvaluation[])
    : [];
  const problems = headerProblems(report, run);
  const runDir = dirname(resolve(run.reportPath));
  for (const page of run.pages) {
    for (const viewport of run.viewports) {
      const pair = `${page}@${viewport}`;
      for (const problem of captureProblems(captures, `${run.url}${page}`, page, viewport, runDir))
        problems.push(`${pair}: ${problem}`);
      const verdict = verdictProblem(evaluations, page, viewport);
      if (verdict) problems.push(`${pair}: ${verdict}`);
    }
  }
  const critical = evaluations.some((evaluation) => evaluation?.verdict === "critical");
  const major = evaluations.some((evaluation) => evaluation?.verdict === "major");
  return { problems, critical, major };
}

const EVALUATION_VERDICT: Record<string, JudgeVerdict> = {
  ok: "pass",
  critical: "fail",
  major: "fail",
  inconclusive: "inconclusive",
  error: "inconclusive",
  not_run: "not_run",
};

function parsedAnalysis(analysis: unknown): Record<string, unknown> | undefined {
  if (typeof analysis !== "string") return undefined;
  let text = analysis.trim();
  if (text.startsWith("```") && text.endsWith("```") && text.length >= 6) {
    const body = text.slice(3, -3);
    const newline = body.indexOf("\n");
    text = newline === -1 ? body.trim() : body.slice(newline + 1).trim();
  }
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** What the run knows that the verifier report does not. */
export interface VisualQaCritiqueContext {
  buildId: string;
  clientId: string;
  writtenTo: string;
  enforcement: JudgeCritique["producer"]["enforcement"];
  effect: JudgeCritique["disposition"]["effect"];
  /** What was judged: the deployed URL or the local build. */
  target: string;
  targetDigest?: string | null;
  env?: NodeJS.ProcessEnv;
}

/**
 * The section 10a critique for one visual QA run (ADR-0021): every defect of
 * every screenshot, with the location and evidence the evaluator gave, what
 * passed, and what could not be assessed.
 */
export function visualQaCritique(
  raw: unknown,
  run: VisualQaRun,
  context: VisualQaCritiqueContext,
): JudgeCritique {
  const report = (raw && typeof raw === "object" ? raw : {}) as VisualQaReport;
  const captures = Array.isArray(report.captures) ? (report.captures as ReportCapture[]) : [];
  const evaluations = Array.isArray(report.evaluations)
    ? (report.evaluations as ReportEvaluation[])
    : [];
  const env = context.env ?? process.env;
  const perTrial: TrialVerdict[] = [];
  const findings: JudgeFinding[] = [];
  const passes: JudgeCritique["passes"] = [];
  const received: JudgeCritique["received"] = [];
  const notAssessed: JudgeCritique["uncertainty"]["not_assessed"] = [];
  const shotOf = (page: string, viewport: string) =>
    captures.find((capture) => capture.page === page && capture.viewport === viewport);
  for (const page of run.pages)
    for (const viewport of run.viewports) {
      const trialId = `${page}::${viewport}#1`;
      const capture = shotOf(page, viewport);
      const evaluation = evaluations.find(
        (candidate) => candidate.page === page && candidate.viewport === viewport,
      );
      if (!evaluation) {
        const why = capture
          ? `capture ${String(capture.status)} (HTTP ${String(capture.http_status)}${capture.final_url ? `, landed on ${String(capture.final_url)}` : ""})`
          : "no capture was attempted";
        perTrial.push({
          trial_id: trialId,
          route: page,
          viewport,
          trial: 1,
          verdict: "not_run",
          detail: why,
        });
        notAssessed.push({ route: page, viewport, what: "screenshot evaluation", why });
        continue;
      }
      const verdict = EVALUATION_VERDICT[String(evaluation.verdict)] ?? "inconclusive";
      perTrial.push({
        trial_id: trialId,
        route: page,
        viewport,
        trial: 1,
        verdict,
        detail: `evaluator verdict ${String(evaluation.verdict)}`,
      });
      const screenshot =
        typeof capture?.screenshot?.path === "string" ? capture.screenshot.path : undefined;
      const analysis = parsedAnalysis(evaluation.analysis);
      if (verdict === "inconclusive" || verdict === "not_run") {
        received.push({
          trial_id: trialId,
          excerpt: excerpt(evaluation.analysis),
          ...(typeof evaluation.error === "string" ? { error: evaluation.error } : {}),
        });
      }
      const defects = Array.isArray(analysis?.defects) ? analysis.defects : [];
      for (const defect of defects) {
        if (!defect || typeof defect !== "object") continue;
        const record = defect as Record<string, unknown>;
        const description = typeof record.description === "string" ? record.description : "";
        findings.push(
          toFinding(
            {
              criterion: typeof record.criterion === "string" ? record.criterion : "unspecified",
              route: page,
              viewport,
              trial_id: trialId,
              screenshot,
              section: record.section,
              selector: record.selector,
              region: record.region,
              quoted_text: record.quoted_text,
              observed:
                typeof record.observed === "string" && record.observed.trim()
                  ? record.observed
                  : description,
              why: typeof record.why === "string" && record.why.trim() ? record.why : description,
              severity: record.severity,
              confidence: record.confidence,
              direction: record.direction,
            },
            `${trialId}#${findings.length + 1}`,
          ),
        );
      }
      const reportedPasses = Array.isArray(analysis?.passes) ? analysis.passes : [];
      for (const pass of reportedPasses) {
        const record = (pass && typeof pass === "object" ? pass : {}) as Record<string, unknown>;
        if (typeof record.observed !== "string" || !record.observed.trim()) continue;
        passes.push({
          criterion: typeof record.criterion === "string" ? record.criterion : "unspecified",
          route: page,
          viewport,
          observed: record.observed,
        });
      }
      if (verdict === "pass")
        passes.push({
          criterion: "no_critical_or_major_defect",
          route: page,
          viewport,
          observed:
            typeof analysis?.summary === "string" && analysis.summary.trim()
              ? analysis.summary
              : "evaluator found no critical or major defect",
        });
    }
  const verdicts = perTrial.map((trial) => trial.verdict);
  const overall: JudgeVerdict = verdicts.includes("fail")
    ? "fail"
    : verdicts.length > 0 && verdicts.every((verdict) => verdict === "pass")
      ? "pass"
      : verdicts.every((verdict) => verdict === "not_run")
        ? "not_run"
        : "inconclusive";
  for (const error of Array.isArray(report.errors) ? report.errors : [])
    if (typeof error === "string") notAssessed.push({ what: "visual QA run", why: error });
  return {
    schema: JUDGE_CRITIQUE_SCHEMA,
    report_id: `${run.runId}:visual_qa`,
    produced_at: new Date().toISOString(),
    producer: {
      judge: "visual_qa",
      model: env.DEEPSEEK_VISION_MODEL?.trim() || DEEPSEEK_DEFAULT_VISION_MODEL,
      settings: {
        prompt_owner: "src/services/llm.ts validateLayout",
        temperature: "adapter default; not pinned (src/services/llm.ts)",
        provider_retry: "none (ADR-0020)",
        target: context.target,
      },
      prompt: {
        ref: "src/services/llm.ts validateLayout + scripts/verify-visual-qa.mjs FINDINGS_REQUEST",
        sha256: null,
        version: typeof report.prompt_version === "string" ? report.prompt_version : "unknown",
      },
      trials_per_pair: 1,
      enforcement: context.enforcement,
    },
    subject: {
      build_id: context.buildId,
      client_id: context.clientId,
      routes: [...run.pages],
      viewports: [...run.viewports],
      artifacts: [
        { kind: "site_build", ref: context.target, sha256: context.targetDigest ?? null },
        { kind: "verifier_report", ref: run.reportPath, sha256: sha256File(run.reportPath) },
        ...captures
          .filter((capture) => typeof capture.screenshot?.path === "string")
          .map((capture) => ({
            kind: "screenshot" as const,
            ref: String(capture.screenshot?.path),
            sha256:
              typeof capture.screenshot?.sha256 === "string" ? capture.screenshot.sha256 : null,
            route: String(capture.page),
            viewport: String(capture.viewport),
          })),
      ],
    },
    verdict: {
      overall,
      per_trial: perTrial,
      computation:
        "one evaluation per route and viewport; pass needs every screenshot captured and judged with no critical or major defect; any critical or major defect fails; an unusable, errored or missing evaluation leaves the run inconclusive",
      reasons: Array.isArray(report.reasons) ? report.reasons.map(String) : [],
    },
    findings,
    uncertainty: {
      trial_disagreement: disagreements(perTrial),
      not_assessed: notAssessed,
      notes: [
        "one evaluation per screenshot: there is no second trial to disagree with",
        "temperature is not pinned, so a repeat run may disagree",
      ],
    },
    passes,
    received,
    disposition: {
      written_to: context.writtenTo,
      returned_to_caller: true,
      shown_to_operator: false,
      fed_to_repair: false,
      effect: context.effect,
      changed_as_result:
        context.effect === "run_continued"
          ? "nothing changed as a result; the findings await a consumer (a challenge, not learning)"
          : "the run stopped; the site was not changed",
    },
  };
}

export class VisualQAStage implements Stage {
  name = "visual-qa";
  version = "4.1.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["deployment" as const],
    outputs: (_ctx: BuildContext) => [],
    resumable: false,
    externalMutation: true,
  };

  constructor(
    private readonly exec: VisualQaExec = (command, args, options) =>
      execFileSync(command, args, options),
    private readonly scriptPath: string = QA_SCRIPT,
    private readonly newRunId: () => string = randomUUID,
  ) {}

  async run(ctx: BuildContext): Promise<void> {
    ctx.visualQaPassed = false;
    if (ctx.dryRun) {
      ctx.qualityEvidence.visualQa = "skipped";
      logger.info("[dry-run] Would run visual QA checks");
      return;
    }
    // Every path below that does not reach a verified PASS leaves the gate failed.
    ctx.qualityEvidence.visualQa = "failed";
    if (!existsSync(this.scriptPath)) {
      logger.error({ script: this.scriptPath }, "Visual QA script not found; gate failed");
      return;
    }
    const deployment = await ctx.evidenceStore.requireDeploymentEvidence();
    const url = trimTrailingSlashes(deployment.value.deploymentUrl ?? "");
    if (!url) {
      logger.error("No deployment URL available; visual QA gate failed");
      return;
    }

    const pages = [
      ...new Set(ctx.domainSpec.routes.map((route) => normalizeRouteSlug(route.slug))),
    ];
    const viewports = VISUAL_QA_VIEWPORTS;
    // A fresh directory per invocation: no earlier report can certify this run.
    const runId = this.newRunId();
    const reportPath = resolve(clientAssetRoot(ctx), "visual-qa", runId, "report.json");
    let exitedZero = true;
    try {
      this.exec(
        process.execPath,
        [
          this.scriptPath,
          "--url",
          url,
          "--pages",
          pages.join(","),
          "--viewports",
          viewports.join(","),
          "--report",
          reportPath,
          "--run-id",
          runId,
          "--client-id",
          ctx.clientId,
        ],
        {
          encoding: "utf-8",
          timeout: verifierTimeoutMs(pages.length * viewports.length),
          stdio: "pipe",
        },
      );
    } catch (error) {
      exitedZero = false;
      logger.warn(
        { error: error instanceof Error ? error.message.slice(0, 500) : String(error) },
        "Visual QA verifier exited non-zero",
      );
    }

    const enforcement = judgeEnforcement();
    const critiqueFile = critiquePath(clientAssetRoot(ctx), "visual_qa");
    let report: unknown;
    try {
      report = JSON.parse(readFileSync(reportPath, "utf-8"));
    } catch {
      writeCritique(
        emptyCritique({
          judge: "visual_qa",
          verdict: "inconclusive",
          reason: `the verifier wrote no readable report (${reportPath})`,
          buildId: ctx.buildId,
          clientId: ctx.clientId,
          enforcement,
          writtenTo: critiqueFile,
          effect: "run_continued",
          artifacts: [specArtifact(ctx.domainSpec)],
          routes: pages,
          viewports: [...viewports],
        }),
      );
      logger.error({ reportPath }, "Visual QA verifier wrote no readable report; gate failed");
      return;
    }
    const run: VisualQaRun = { runId, url, pages, viewports, reportPath, exitedZero };
    const { problems, critical, major } = assessVisualQaReport(report, run);
    // The critique is written before the verdict acts, so every finding can be
    // located and read without re-running the evaluator.
    writeCritique(
      visualQaCritique(report, run, {
        buildId: ctx.buildId,
        clientId: ctx.clientId,
        writtenTo: critiqueFile,
        enforcement,
        effect: critical || major ? "run_stopped" : "run_continued",
        target: url,
      }),
    );
    if (critical || major)
      throw new BuildError(
        "VISUAL_QA_FAILED",
        `Visual QA evaluator reported ${critical ? "critical" : "major"} defects (report: ${critiqueFile})`,
        false,
        { reportPath, critique: critiqueFile },
      );
    if (problems.length) {
      logger.error(
        { reportPath, problems: problems.slice(0, 20), total: problems.length },
        "Visual QA did not pass; gate failed",
      );
      return;
    }
    ctx.visualQaPassed = true;
    ctx.qualityEvidence.visualQa = "passed";
    logger.info(
      { url, reportPath, routes: pages.length, viewports: viewports.length },
      "Visual QA passed",
    );
  }
}
