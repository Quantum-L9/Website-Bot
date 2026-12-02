// L9_META: layer=stage, role=visual_qa, stage_index=13, status=active, version=5.0.0
//
// Visual QA (ADR-0021). The verifier (scripts/verify-visual-qa.mjs) captures
// every spec route at every required viewport and has the vision evaluator
// judge each screenshot; the stage re-verifies the structured report it wrote
// for this run and writes the section 10a critique. PASS requires a current,
// complete, conclusive report, never a zero exit or a marker string.
//
//   PreDeployVisualQAStage  (src/stages/PreDeployVisualQAStage.ts) evaluates the LOCAL build, served from dist/,
//                           before anything is published, so findings exist
//                           before anything is live. Calls go through the
//                           build's budgeted adapter (ctx.llm).
//   VisualQAStage           after deployment: checks every deployed route is
//                           reachable, reporting a deployment-protection login
//                           wall as its own condition (AUTH_WALL). It asks the
//                           model nothing when the local build was evaluated;
//                           only a run without that evaluation evaluates the
//                           deployment instead, so no provider call repeats.
//
// The verdict acts under the judge enforcement setting: advisory records it
// and the run continues; blocking stops the run with VISUAL_QA_FAILED naming
// the cause. A failure is never swallowed: the cause recorded is the one that
// occurred. Reachability is deterministic and blocks in both modes, except an
// auth wall, which blocks only under blocking enforcement.

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { buildVisualQaEvidence } from "../pipeline/evidence/VisualQaEvidence.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { DEEPSEEK_DEFAULT_VISION_MODEL, TASK_PROFILES, TaskType } from "../services/llm.js";
import {
  loadLlmModelConfig,
  loadShippedLlmModelConfig,
  resolveProfile,
} from "../services/llm-config.js";
import { type JudgeEnforcement, judgeEnforcement } from "../validation/judge-enforcement.js";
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
  /** Why the capture failed, when it did (scripts/verify-visual-qa.mjs captureOne). */
  error?: unknown;
}

interface ReportEvaluation {
  page?: unknown;
  viewport?: unknown;
  verdict?: unknown;
  analysis?: unknown;
  error?: unknown;
  /** Why the evaluation is not "ok": scripts/verify-visual-qa.mjs assessReply / evaluatorFailure. */
  reason?: unknown;
}

/**
 * The criterion a judge named, or "unspecified". The shared judge report
 * requires a non-empty string, and a reply's own fields must never make the
 * critique invalid (an empty or non-string criterion once failed the write,
 * and with it a mandatory stage under advisory enforcement).
 */
function criterionOf(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "unspecified";
}

/** Why a screenshot was not judged: its capture status, HTTP status, landing URL and error. */
function captureCause(capture: ReportCapture): string {
  const landed = capture.final_url ? `, landed on ${String(capture.final_url)}` : "";
  const error = typeof capture.error === "string" && capture.error ? `: ${capture.error}` : "";
  return `capture ${String(capture.status)} (HTTP ${String(capture.http_status)}${landed})${error}`;
}

/** "CODE: detail" for an evaluation's recorded reason, or undefined. */
function reasonText(evaluation: ReportEvaluation): string | undefined {
  const reason = evaluation.reason as { code?: unknown; detail?: unknown } | undefined;
  if (!reason || typeof reason.code !== "string") return undefined;
  return typeof reason.detail === "string" && reason.detail
    ? `${reason.code}: ${reason.detail}`
    : reason.code;
}

/** The visual judge's effective sampling settings, from the layout_validation profile. */
export function visualJudgeSettings(env: NodeJS.ProcessEnv): {
  temperature: number | string;
  max_output_tokens: number | string;
  pinned: boolean;
} {
  try {
    const config = loadLlmModelConfig({
      env,
      profileNames: TASK_PROFILES,
      shipped: loadShippedLlmModelConfig(TASK_PROFILES),
    });
    const profile = resolveProfile(config, TaskType.LAYOUT_VALIDATION);
    const temperature = profile.parameters.temperature;
    return {
      temperature: temperature ?? "provider default; not pinned (layout_validation profile)",
      max_output_tokens:
        profile.maxOutputTokens ?? "call default (layout_validation profile sets none)",
      pinned: temperature !== undefined,
    };
  } catch (error) {
    const why = `unresolved: ${error instanceof Error ? error.message : String(error)}`;
    return { temperature: why, max_output_tokens: why, pinned: false };
  }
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
  const judge = visualJudgeSettings(env);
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
        const why = capture ? captureCause(capture) : "no capture was attempted";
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
        // The exact reason when the evaluation is not a clean verdict.
        detail: reasonText(evaluation)
          ? `evaluator verdict ${String(evaluation.verdict)}: ${reasonText(evaluation)}`
          : `evaluator verdict ${String(evaluation.verdict)}`,
      });
      const screenshot =
        typeof capture?.screenshot?.path === "string" ? capture.screenshot.path : undefined;
      const analysis = parsedAnalysis(evaluation.analysis);
      if (verdict === "inconclusive" || verdict === "not_run") {
        const why =
          reasonText(evaluation) ??
          (typeof evaluation.error === "string" ? evaluation.error : undefined);
        received.push({
          trial_id: trialId,
          excerpt: excerpt(evaluation.analysis),
          ...(why ? { error: why } : {}),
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
              criterion: criterionOf(record.criterion),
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
          criterion: criterionOf(record.criterion),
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
        temperature: judge.temperature,
        max_output_tokens: judge.max_output_tokens,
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
        judge.pinned
          ? `temperature pinned at ${String(judge.temperature)} (layout_validation profile); a repeat run can still differ, as the provider does not guarantee determinism`
          : "temperature is not pinned, so a repeat run may disagree",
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

/** The verifier module's in-process surface (scripts/verify-visual-qa.mjs). */
export interface VisualQaVerifierModule {
  VIEWPORTS: Array<{ name: string; width: number; height: number }>;
  runVisualQa(invocation: object, deps: object): Promise<unknown>;
  defaultDeps(env?: NodeJS.ProcessEnv): Record<string, unknown>;
  isAuthWall(finalUrl: unknown, pageText: unknown): boolean;
}

export async function loadVerifier(
  scriptPath: string = QA_SCRIPT,
): Promise<VisualQaVerifierModule> {
  return (await import(pathToFileURL(resolve(scriptPath)).href)) as VisualQaVerifierModule;
}

export const routesOf = (ctx: BuildContext): string[] => [
  ...new Set(ctx.domainSpec.routes.map((route) => normalizeRouteSlug(route.slug))),
];

const describeProblems = (problems: string[]): string =>
  problems.length > 5
    ? `${problems.slice(0, 5).join("; ")}; and ${problems.length - 5} more`
    : problems.join("; ");

export interface Assessed {
  report: unknown;
  run: VisualQaRun;
  problems: string[];
  critical: boolean;
  major: boolean;
}

/**
 * Write the critique, record the verdict, and act on it under the
 * enforcement setting. The cause is always the one observed.
 */
/**
 * Write the run's visual-qa-report.json into the build's evidence directory and
 * index (VQA-3): every route x viewport with its verdict, reasons, defects,
 * inconclusive cause, reply digest and length, and screenshot size. Written
 * before the verdict settles, so a run the verdict or the budget stops still
 * leaves it. A write failure is a code or environment fault and fails loudly.
 */
export async function recordVisualQaEvidence(
  ctx: BuildContext,
  report: unknown,
  run: VisualQaRun,
  target: string,
): Promise<void> {
  await ctx.evidenceStore.writeVisualQa(
    buildVisualQaEvidence({
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      runId: run.runId,
      target,
      reportPath: run.reportPath,
      pages: run.pages,
      viewports: run.viewports,
      report,
    }),
  );
}

export function settle(
  ctx: BuildContext,
  assessed: Assessed,
  enforcement: JudgeEnforcement,
  target: { label: string; digest?: string | null },
  options: { runStopping?: boolean } = {},
): void {
  const { report, run, problems, critical, major } = assessed;
  const critiqueFile = critiquePath(clientAssetRoot(ctx), "visual_qa");
  const effectFor = (ok: boolean) =>
    // runStopping: the run stops for another cause (the build's budget), so
    // the critique must not claim it continued.
    !options.runStopping && (ok || enforcement.mode === "advisory")
      ? "run_continued"
      : "run_stopped";
  let passed = problems.length === 0 && !critical && !major;
  try {
    writeCritique(
      visualQaCritique(report, run, {
        buildId: ctx.buildId,
        clientId: ctx.clientId,
        writtenTo: critiqueFile,
        enforcement,
        effect: effectFor(passed),
        target: target.label,
        targetDigest: target.digest ?? null,
      }),
    );
  } catch (error) {
    // The judge's own output could not be written as a valid critique. That is
    // an inconclusive judgement, recorded with its cause; it is never allowed
    // to stop an advisory run (AUD2-F10). A failure of this fallback write is
    // an environment fault and fails loudly.
    const why = `the visual QA critique could not be written: ${error instanceof Error ? error.message : String(error)}`;
    passed = false;
    writeCritique(
      emptyCritique({
        judge: "visual_qa",
        verdict: "inconclusive",
        reason: why,
        buildId: ctx.buildId,
        clientId: ctx.clientId,
        enforcement,
        writtenTo: critiqueFile,
        effect: effectFor(false),
        artifacts: [specArtifact(ctx.domainSpec)],
        routes: [...run.pages],
        viewports: [...run.viewports],
      }),
    );
    problems.push(why);
  }
  ctx.visualQaPassed = passed;
  ctx.qualityEvidence.visualQa = passed ? "passed" : "failed";
  if (passed) {
    logger.info(
      { target: target.label, critique: critiqueFile, routes: run.pages.length },
      "Visual QA passed",
    );
    return;
  }
  const cause = critical
    ? "the evaluator reported critical defects"
    : major
      ? "the evaluator reported major defects"
      : `visual QA did not pass: ${describeProblems(problems)}`;
  if (enforcement.mode === "advisory") {
    logger.warn(
      { critique: critiqueFile, problems: problems.slice(0, 20), total: problems.length },
      `Visual QA: ${cause}; advisory enforcement records the verdict and the run continues`,
    );
    return;
  }
  throw new BuildError(
    "VISUAL_QA_FAILED",
    `Visual QA refused under blocking judge enforcement: ${cause} (critique: ${critiqueFile})`,
    false,
    { reportPath: run.reportPath, critique: critiqueFile, problems: problems.slice(0, 50) },
  );
}

/** A visual QA that could not produce a report: recorded, then acted on like any verdict. */
export function settleWithoutReport(
  ctx: BuildContext,
  enforcement: JudgeEnforcement,
  verdict: "not_run" | "inconclusive",
  reason: string,
): void {
  const critiqueFile = critiquePath(clientAssetRoot(ctx), "visual_qa");
  writeCritique(
    emptyCritique({
      judge: "visual_qa",
      verdict,
      reason,
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      enforcement,
      writtenTo: critiqueFile,
      effect: enforcement.mode === "advisory" ? "run_continued" : "run_stopped",
      artifacts: [specArtifact(ctx.domainSpec)],
      routes: routesOf(ctx),
      viewports: [...VISUAL_QA_VIEWPORTS],
    }),
  );
  ctx.visualQaPassed = false;
  ctx.qualityEvidence.visualQa = "failed";
  if (enforcement.mode === "advisory") {
    logger.warn(
      { critique: critiqueFile, reason },
      "Visual QA did not run; advisory enforcement continues",
    );
    return;
  }
  throw new BuildError(
    "VISUAL_QA_FAILED",
    `Visual QA ${verdict === "not_run" ? "could not run" : "is inconclusive"} under blocking judge enforcement: ${reason} (critique: ${critiqueFile})`,
    false,
    { critique: critiqueFile },
  );
}

/** One deployed route's reachability (no browser, no model). */
export interface RouteReachability {
  route: string;
  url: string;
  http_status: number;
  final_url: string | null;
  condition: "reachable" | "auth_wall" | "http_error" | "unreachable";
  detail?: string;
}

export const REACHABILITY_REPORT_SCHEMA = "website-bot.visual-qa-reachability/v1";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Visible text of an HTML body, tags dropped (a linear scan, no backtracking). */
function visibleText(html: string): string {
  let text = "";
  let inTag = false;
  for (const char of html) {
    if (char === "<") inTag = true;
    else if (char === ">" && inTag) {
      inTag = false;
      text += " ";
    } else if (!inTag) text += char;
  }
  return text;
}

/** Probe every route of a deployment; a login wall is its own condition. */
export async function probeDeployment(
  url: string,
  pages: readonly string[],
  fetchImpl: FetchLike,
  isAuthWall: VisualQaVerifierModule["isAuthWall"],
): Promise<RouteReachability[]> {
  const results: RouteReachability[] = [];
  for (const route of pages) {
    const target = `${url}${route}`;
    try {
      const response = await fetchImpl(target, { redirect: "follow" });
      const body = await response.text().catch(() => "");
      const finalUrl = response.url || target;
      const wall =
        response.status === 401 ||
        response.status === 403 ||
        isAuthWall(finalUrl, visibleText(body));
      results.push({
        route,
        url: target,
        http_status: response.status,
        final_url: finalUrl,
        condition: wall ? "auth_wall" : response.ok ? "reachable" : "http_error",
        ...(wall ? { detail: "deployment protection answered with a login wall" } : {}),
      });
    } catch (error) {
      results.push({
        route,
        url: target,
        http_status: 0,
        final_url: null,
        condition: "unreachable",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}

export class VisualQAStage implements Stage {
  name = "visual-qa";
  version = "5.3.0";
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
    private readonly fetchImpl: FetchLike = fetch,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {}

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      if (ctx.qualityEvidence.visualQa === "pending") ctx.qualityEvidence.visualQa = "skipped";
      logger.info("[dry-run] Would check the deployed site");
      return;
    }
    const enforcement = judgeEnforcement(this.env);
    // The local build was already evaluated this run: only reachability is
    // checked here, so the model is never asked twice.
    const evaluated = ctx.qualityEvidence.visualQa !== "pending";
    if (!existsSync(this.scriptPath)) {
      settleWithoutReport(
        ctx,
        enforcement,
        "not_run",
        `visual QA script ${this.scriptPath} not found`,
      );
      return;
    }
    const deployment = await ctx.evidenceStore.requireDeploymentEvidence();
    const url = trimTrailingSlashes(deployment.value.deploymentUrl ?? "");
    if (!url) {
      if (evaluated)
        throw new BuildError("VISUAL_QA_FAILED", "No deployment URL to check after deployment");
      settleWithoutReport(ctx, enforcement, "not_run", "no deployment URL available");
      return;
    }
    if (evaluated) await this.checkReachability(ctx, url, enforcement);
    else await this.evaluateDeployment(ctx, url, enforcement);
  }

  /** Every deployed route answers; an auth wall is reported as such. */
  private async checkReachability(
    ctx: BuildContext,
    url: string,
    enforcement: JudgeEnforcement,
  ): Promise<void> {
    const verifier = await loadVerifier(this.scriptPath);
    const routes = await probeDeployment(url, routesOf(ctx), this.fetchImpl, verifier.isAuthWall);
    const reportPath = resolve(clientAssetRoot(ctx), "visual-qa", "reachability.json");
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(
      reportPath,
      `${JSON.stringify({ schema: REACHABILITY_REPORT_SCHEMA, build_id: ctx.buildId, target_url: url, routes }, null, 2)}\n`,
      "utf-8",
    );
    const broken = routes.filter(
      (route) => route.condition === "http_error" || route.condition === "unreachable",
    );
    const walled = routes.filter((route) => route.condition === "auth_wall");
    if (broken.length)
      throw new BuildError(
        "VISUAL_QA_FAILED",
        `Deployed site is not reachable: ${broken.map((route) => `${route.route} ${route.condition} (HTTP ${route.http_status}${route.detail ? `, ${route.detail}` : ""})`).join("; ")} (report: ${reportPath})`,
        false,
        { condition: "UNREACHABLE", reportPath },
      );
    if (walled.length) {
      const message = `Deployed site is behind a login wall (AUTH_WALL) on ${walled.map((route) => route.route).join(", ")}: deployment protection is on, so visitors cannot see it (report: ${reportPath})`;
      if (enforcement.mode === "blocking")
        throw new BuildError("VISUAL_QA_FAILED", message, false, {
          condition: "AUTH_WALL",
          reportPath,
        });
      logger.warn({ reportPath, condition: "AUTH_WALL" }, message);
      return;
    }
    logger.info({ url, reportPath, routes: routes.length }, "Deployed site is reachable");
  }

  /** A run without a local evaluation evaluates the deployment instead. */
  private async evaluateDeployment(
    ctx: BuildContext,
    url: string,
    enforcement: JudgeEnforcement,
  ): Promise<void> {
    const pages = routesOf(ctx);
    const viewports = VISUAL_QA_VIEWPORTS;
    // A fresh directory per invocation: no earlier report can certify this run.
    const runId = this.newRunId();
    const reportPath = resolve(clientAssetRoot(ctx), "visual-qa", runId, "report.json");
    let exitedZero = true;
    let exitCause: string | undefined;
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
      exitCause = error instanceof Error ? error.message.slice(0, 500) : String(error);
      logger.warn({ error: exitCause }, "Visual QA verifier exited non-zero");
    }
    let report: unknown;
    try {
      report = JSON.parse(readFileSync(reportPath, "utf-8"));
    } catch {
      await recordVisualQaEvidence(
        ctx,
        undefined,
        { runId, url, pages, viewports, reportPath, exitedZero },
        url,
      );
      settleWithoutReport(
        ctx,
        enforcement,
        "inconclusive",
        `the verifier wrote no readable report (${reportPath})${exitCause ? `; it exited with: ${exitCause}` : ""}`,
      );
      return;
    }
    const run: VisualQaRun = { runId, url, pages, viewports, reportPath, exitedZero };
    await recordVisualQaEvidence(ctx, report, run, url);
    settle(ctx, { report, run, ...assessVisualQaReport(report, run) }, enforcement, {
      label: url,
    });
  }
}
