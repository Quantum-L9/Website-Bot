// L9_META: layer=script, role=live_local_proof_records, status=active, version=1.0.0
//
// Reads one build's own records after it ran, and reduces them to what the
// evidence record states. Summaries carry counts, verdicts, rule ids and
// reason codes only: never a judge's observed text, a received excerpt or any
// other model output.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BUILD_ECONOMICS_FILE,
  type BuildEconomics,
  formatEconomicsReport,
  validateBuildEconomics,
} from "../../../src/pipeline/evidence/BuildEconomics.js";
import type { JudgeCritique, JudgeName } from "../../../src/validation/judge-report.js";
import type { SiteQualityReport } from "../../../src/validation/site-quality/checks.js";

export const SITE_QUALITY_FILE = "site-quality-report.json";
export const JUDGES: readonly JudgeName[] = ["visual_qa", "blind_judge"];

/** A record that was read, absent, or present and unreadable (with why). */
export type Read<T> =
  | { state: "read"; value: T }
  | { state: "absent" }
  | { state: "invalid"; reason: string };

function readJson(path: string): Read<unknown> {
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { state: "absent" };
    return { state: "invalid", reason: (error as NodeJS.ErrnoException).code ?? "unreadable" };
  }
  try {
    return { state: "read", value: JSON.parse(text) as unknown };
  } catch {
    return { state: "invalid", reason: "not JSON" };
  }
}

export function readEconomics(evidenceDir: string): Read<BuildEconomics> {
  const raw = readJson(join(evidenceDir, BUILD_ECONOMICS_FILE));
  if (raw.state !== "read") return raw;
  try {
    validateBuildEconomics(raw.value);
    return { state: "read", value: raw.value };
  } catch (error) {
    return { state: "invalid", reason: error instanceof Error ? error.message : String(error) };
  }
}

export function readSiteQuality(evidenceDir: string): Read<SiteQualityReport> {
  const raw = readJson(join(evidenceDir, SITE_QUALITY_FILE));
  if (raw.state !== "read") return raw;
  const value = raw.value as Partial<SiteQualityReport>;
  if (typeof value.status !== "string" || !Array.isArray(value.findings))
    return { state: "invalid", reason: "not a site-quality report" };
  return { state: "read", value: value as SiteQualityReport };
}

/** build/assets/<client>/<build>/judge-reports/<judge>.json, relative to the Website-Bot checkout. */
export function judgeReportPath(
  repo: string,
  clientId: string,
  buildId: string,
  judge: JudgeName,
): string {
  return join(repo, "build", "assets", clientId, buildId, "judge-reports", `${judge}.json`);
}

export function readJudge(path: string): Read<JudgeCritique> {
  const raw = readJson(path);
  if (raw.state !== "read") return raw;
  const value = raw.value as Partial<JudgeCritique>;
  if (!value.verdict || !Array.isArray(value.findings))
    return { state: "invalid", reason: "not a judge critique" };
  return { state: "read", value: value as JudgeCritique };
}

/* ── Reductions ──────────────────────────────────────────────────────────── */

export interface StageProgress {
  /** The last stage, in record order, that completed. */
  furthestCompleted?: string;
  /** Stages that did not complete, with their last error code. */
  notCompleted: Array<{ stage: string; status: string; errorCode?: string }>;
  stageAttempts: number;
  passes: Array<{ run: number; resumed: boolean; status: string; wallTimeMs?: number }>;
  wallTimeMs: number;
}

export function stageProgress(economics: BuildEconomics): StageProgress {
  const completed = economics.stages.filter((stage) => stage.status === "completed");
  return {
    ...(completed.length > 0 ? { furthestCompleted: completed.at(-1)?.stage } : {}),
    notCompleted: economics.stages
      .filter((stage) => stage.status !== "completed")
      .map((stage) => ({
        stage: stage.stage,
        status: stage.status,
        ...(stage.last_error_code ? { errorCode: stage.last_error_code } : {}),
      })),
    stageAttempts: economics.totals.stage_attempts,
    passes: economics.runs.map((run) => ({
      run: run.run,
      resumed: run.resumed,
      status: run.status,
      ...(run.wall_time_ms !== undefined ? { wallTimeMs: run.wall_time_ms } : {}),
    })),
    wallTimeMs: economics.totals.wall_time_ms,
  };
}

/** The combined cost report text, exactly as scripts/build-economics-report.ts prints it. */
export function costReport(economics: BuildEconomics): string {
  return formatEconomicsReport(economics);
}

export interface SiteQualitySummary {
  status: string;
  pages: number;
  fail: number;
  warn: number;
  /** "rule severity" → count, sorted. */
  byRuleAndSeverity: Array<{ rule: string; severity: string; count: number }>;
  errors: number;
}

export function siteQualitySummary(report: SiteQualityReport): SiteQualitySummary {
  const counts = new Map<string, number>();
  for (const finding of report.findings) {
    const key = `${finding.rule ?? finding.check}\u0000${finding.severity}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    status: report.status,
    pages: report.summary?.pages ?? report.pages?.length ?? 0,
    fail: report.summary?.fail ?? 0,
    warn: report.summary?.warn ?? 0,
    byRuleAndSeverity: [...counts]
      .map(([key, count]) => {
        const [rule = "", severity = ""] = key.split("\u0000");
        return { rule, severity, count };
      })
      .sort((a, b) => a.rule.localeCompare(b.rule) || a.severity.localeCompare(b.severity)),
    errors: report.errors?.length ?? 0,
  };
}

export interface JudgeSummary {
  judge: string;
  overall: string;
  enforcement: string;
  effect: string;
  trials: number;
  /** per-trial verdict → count. */
  perTrial: Record<string, number>;
  /** finding severity → count. */
  findingsBySeverity: Record<string, number>;
  findings: number;
  unsupportedFindings: number;
  /** The verdict's own reason codes (verdict.reasons), deduplicated. */
  reasons: string[];
  /**
   * Per-evaluation reason → count, from each trial's machine reason when the
   * report carries one (a `reason` field, or a code at the start of `detail`).
   */
  perEvaluationReasons: Record<string, number>;
  notAssessed: number;
}

const increment = (record: Record<string, number>, key: string): void => {
  record[key] = (record[key] ?? 0) + 1;
};

/** A trial's machine reason: an explicit `reason`, else a leading UPPER_SNAKE code in `detail`. */
function trialReason(trial: Record<string, unknown>): string | undefined {
  for (const key of ["reason", "reason_code", "code"]) {
    const value = trial[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  const detail = trial.detail;
  if (typeof detail === "string") return /^[A-Z][A-Z0-9_]{2,}/.exec(detail.trim())?.[0];
  return undefined;
}

export function judgeSummary(critique: JudgeCritique): JudgeSummary {
  const perTrial: Record<string, number> = {};
  const perEvaluationReasons: Record<string, number> = {};
  for (const trial of critique.verdict.per_trial ?? []) {
    increment(perTrial, trial.verdict);
    const reason = trialReason(trial as unknown as Record<string, unknown>);
    if (reason) increment(perEvaluationReasons, reason);
  }
  const findingsBySeverity: Record<string, number> = {};
  for (const finding of critique.findings) increment(findingsBySeverity, finding.severity);
  return {
    judge: critique.producer?.judge ?? "unknown",
    overall: critique.verdict.overall,
    enforcement: critique.producer?.enforcement?.mode ?? "unknown",
    effect: critique.disposition?.effect ?? "unknown",
    trials: critique.verdict.per_trial?.length ?? 0,
    perTrial,
    findingsBySeverity,
    findings: critique.findings.length,
    unsupportedFindings: critique.findings.filter((finding) => finding.supported === false).length,
    // Codes only: a reason without a leading UPPER_SNAKE code is counted, not quoted.
    reasons: [
      ...new Set(
        (critique.verdict.reasons ?? []).map(
          (reason) => /^[A-Z][A-Z0-9_]{2,}/.exec(String(reason).trim())?.[0] ?? "UNCODED_REASON",
        ),
      ),
    ],
    perEvaluationReasons,
    notAssessed: critique.uncertainty?.not_assessed?.length ?? 0,
  };
}
