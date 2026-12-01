// L9_META: layer=script, role=live_local_proof_outcome, status=active, version=1.0.0
//
// Renders one build's outcome.md in the docs/evidence/README.md format from
// that build's own records, and writes it only after scrubbing every
// registered secret value and confirming none remains.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { BuildEconomics } from "../../../src/pipeline/evidence/BuildEconomics.js";
import type { JudgeCritique } from "../../../src/validation/judge-report.js";
import type { SiteQualityReport } from "../../../src/validation/site-quality/checks.js";
import {
  costReport,
  judgeSummary,
  type Read,
  siteQualitySummary,
  stageProgress,
} from "./records.js";

export interface PassRecord {
  kind: "initial" | "resume";
  startedAt: string;
  finishedAt: string;
  exitCode: number | null;
  wallMs: number;
  /** Failure lines from the pass's output, already scrubbed. */
  failureLines: string[];
}

export interface BuildOutcome {
  number: number;
  buildId: string;
  capUsd: number;
  spec: string;
  revisions: { websiteBot: string; seoBot: string; seoBotOriginMain?: string };
  passes: PassRecord[];
  completed: boolean;
  economics: Read<BuildEconomics>;
  siteQuality: Read<SiteQualityReport>;
  judges: Array<{ judge: string; path: string; critique: Read<JudgeCritique> }>;
  notes: string[];
}

export interface SeriesOutcome {
  requested: number;
  /** One entry per build attempted so far, in order. */
  builds: Array<{ buildId: string; completed: boolean; resumed: boolean }>;
  /** Why the series stopped early, if it did. */
  stoppedEarly?: string;
}

/** The acceptance target: N consecutive completed builds, none resumed. */
export function acceptance(series: SeriesOutcome): { met: boolean; statement: string } {
  const clean = series.builds.filter((build) => build.completed && !build.resumed).length;
  const met =
    series.builds.length === series.requested &&
    series.builds.every((build) => build.completed && !build.resumed);
  if (met)
    return {
      met,
      statement: `MET: ${series.requested} consecutive completed build(s) with no resume`,
    };
  const stopped = series.stoppedEarly ? `; series stopped: ${series.stoppedEarly}` : "";
  const statement =
    `NOT MET: target ${series.requested} consecutive completed build(s) with no resume; ` +
    `${series.builds.length} attempted, ${clean} completed without resume${stopped}`;
  return { met, statement };
}

const seconds = (ms: number | undefined): string =>
  ms === undefined ? "n/a" : `${Math.round(ms / 1000)} s`;

const cell = (text: string): string => text.replaceAll("|", String.raw`\|`).replaceAll("\n", " ");

function readNote<T>(read: Read<T>, what: string): string | undefined {
  if (read.state === "absent") return `${what}: not written by this build`;
  if (read.state === "invalid") return `${what}: present but unreadable (${read.reason})`;
  return undefined;
}

function resultLine(build: BuildOutcome): string {
  const progress =
    build.economics.state === "read" ? stageProgress(build.economics.value) : undefined;
  const furthest = progress?.furthestCompleted
    ? `; furthest completed stage \`${progress.furthestCompleted}\``
    : "";
  const resumed = build.passes.some((pass) => pass.kind === "resume") ? " after one resume" : "";
  if (build.completed) return `**completed**${resumed}${furthest}`;
  const stillFailed = resumed ? " (resumed once, still failed)" : "";
  return `failed${stillFailed}${furthest}`;
}

function failureLine(build: BuildOutcome): string {
  if (build.completed) return "none";
  const progress =
    build.economics.state === "read" ? stageProgress(build.economics.value) : undefined;
  const stopped =
    progress?.notCompleted.find((stage) => stage.status === "failed") ??
    progress?.notCompleted.at(-1);
  if (!stopped) return "see Failure below";
  const code = stopped.errorCode ? ` (${stopped.errorCode})` : "";
  return `stage \`${stopped.stage}\` ${stopped.status}${code}; see Failure below`;
}

function measurementsLine(build: BuildOutcome): string {
  const passes = build.passes
    .map((pass) => `${pass.kind} ${seconds(pass.wallMs)} (exit ${pass.exitCode ?? "none"})`)
    .join(", ");
  if (build.economics.state !== "read") return `${passes}; build economics not read (see Records)`;
  const progress = stageProgress(build.economics.value);
  const combined = build.economics.value.combined;
  let cost = "no combined cost view in this record";
  if (combined) {
    const incomplete = combined.complete ? "" : ", not complete: see the cost report";
    cost = `combined measured spend ${combined.total_measured_usd.toFixed(4)} USD (Website-Bot ${combined.website_bot.spend_usd.toFixed(4)}, SEO-Bot ${combined.seo_bot.measured_usd.toFixed(4)})${incomplete}`;
  }
  return `${passes}; build wall time ${seconds(progress.wallTimeMs)}; ${progress.stageAttempts} stage attempts over ${progress.passes.length} pass(es); ${cost}`;
}

function gatesLine(build: BuildOutcome): string {
  if (build.siteQuality.state !== "read")
    return readNote(build.siteQuality, "site-quality report") ?? "";
  const summary = siteQualitySummary(build.siteQuality.value);
  return `rendered-site quality checker ${summary.status}: ${summary.fail} failure(s), ${summary.warn} warning(s) over ${summary.pages} page(s) (by rule below). No waiver`;
}

function costSection(build: BuildOutcome, economicsNote: string | undefined): string {
  if (build.economics.state !== "read") return economicsNote ?? "";
  const fence = "```";
  const report = costReport(build.economics.value);
  return `From \`build-economics.json\`, as \`scripts/build-economics-report.ts\` prints it:\n\n${fence}text\n${report}\n${fence}`;
}

function judgesLine(build: BuildOutcome): string {
  const parts = build.judges.map(({ judge, critique }) => {
    if (critique.state === "absent") return `${judge}: no report (judge not run)`;
    if (critique.state === "invalid") return `${judge}: unreadable (${critique.reason})`;
    const summary = judgeSummary(critique.value);
    return `${judge}: ${summary.overall} (${summary.enforcement}, ${summary.effect})`;
  });
  return parts.join("; ") || "none";
}

function judgeSection(build: BuildOutcome): string {
  const blocks = build.judges.map(({ judge, path, critique }) => {
    if (critique.state !== "read") return `### ${judge}\n\n${readNote(critique, "report") ?? ""}`;
    const s = judgeSummary(critique.value);
    const counts = (record: Record<string, number>) =>
      Object.entries(record)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, count]) => `${key} ${count}`)
        .join(", ") || "none";
    return [
      `### ${judge}`,
      "",
      "| Item | Value |",
      "|---|---|",
      `| Report | \`${path}\` (not committed; summarised here, no model output) |`,
      `| Overall verdict | ${s.overall} |`,
      `| Enforcement and effect | ${s.enforcement}; ${s.effect} |`,
      `| Trials | ${s.trials}: ${counts(s.perTrial)} |`,
      `| Per-evaluation reasons | ${counts(s.perEvaluationReasons)} |`,
      `| Verdict reason codes | ${s.reasons.join(", ") || "none"} |`,
      `| Findings | ${s.findings} (${counts(s.findingsBySeverity)}); ${s.unsupportedFindings} without a location or evidence |`,
      `| Not assessed | ${s.notAssessed} |`,
    ].join("\n");
  });
  return blocks.join("\n\n") || "No judge report was written.";
}

function gatesSection(build: BuildOutcome): string {
  if (build.siteQuality.state !== "read")
    return readNote(build.siteQuality, "site-quality report") ?? "";
  const summary = siteQualitySummary(build.siteQuality.value);
  const rows = summary.byRuleAndSeverity.map(
    (row) => `| ${row.rule} | ${row.severity} | ${row.count} |`,
  );
  return [
    `Rendered-site quality checker: **${summary.status}**, ${summary.pages} page(s), ${summary.fail} failure(s), ${summary.warn} warning(s), ${summary.errors} checker error(s).`,
    "",
    "| Rule | Severity | Count |",
    "|---|---|---|",
    ...(rows.length > 0 ? rows : ["| none | | 0 |"]),
  ].join("\n");
}

function passesSection(build: BuildOutcome): string {
  const rows = build.passes.map(
    (pass) =>
      `| ${pass.kind} | ${pass.startedAt} | ${pass.finishedAt} | ${seconds(pass.wallMs)} | ${pass.exitCode ?? "none"} |`,
  );
  const failures = build.passes
    .filter((pass) => pass.failureLines.length > 0)
    .map((pass) => [`${pass.kind} pass:`, "", "```text", ...pass.failureLines, "```"].join("\n"));
  return [
    "| Pass | Started (UTC) | Finished (UTC) | Wall | Exit |",
    "|---|---|---|---|---|",
    ...rows,
    ...(failures.length > 0
      ? [
          "",
          "## Failure",
          "",
          "Exact failure lines from the build's output, scrubbed:",
          "",
          ...failures,
        ]
      : []),
  ].join("\n");
}

export function renderOutcome(build: BuildOutcome, series: SeriesOutcome): string {
  const first = build.passes[0];
  const last = build.passes.at(-1);
  const target = acceptance(series);
  const seoMain = build.revisions.seoBotOriginMain
    ? ` (origin/main \`${build.revisions.seoBotOriginMain}\`)`
    : "";
  const economicsNote = readNote(build.economics, "build economics");
  return `# Live local-proof: ${build.buildId}

| Field | Value |
|---|---|
| Run | \`${build.buildId}\`, ${first?.startedAt ?? "n/a"} to ${last?.finishedAt ?? "n/a"} (UTC), CTO, harness \`scripts/acceptance/live-local-proof\`; build ${series.builds.findIndex((entry) => entry.buildId === build.buildId) + 1} of ${series.requested} in this series |
| Purpose | Campaign 9 live proof (acceptance item 1 "Live", gates G1 and G2) |
| Revisions | Website-Bot \`${build.revisions.websiteBot}\`; SEO-Bot \`${build.revisions.seoBot}\`${seoMain} |
| Mode and input | local-proof, redesign intent; spec \`${build.spec}\`; live DeepSeek, no DataForSEO (refused by the harness); both bots hydrated from Infisical only; per-build cap ${build.capUsd} USD (combined, both bots) |
| Result | ${cell(resultLine(build))} |
| Failure | ${cell(failureLine(build))} |
| Measurements | ${cell(measurementsLine(build))} |
| Gates | ${cell(gatesLine(build))} |
| Judge reports | ${cell(judgesLine(build))} |
| Follow-up | ${cell(build.completed ? "none from this build" : "the defect named under Failure")} |

## Acceptance target

${target.statement}.

## Passes

${passesSection(build)}

## Cost report

${costSection(build, economicsNote)}

## Gates

${gatesSection(build)}

## Judges

${judgeSection(build)}

## Notes

${[...build.notes, "No secret, token or key is in this record: every line was scrubbed of all bootstrap and hydrated values before it was written."].map((note) => `- ${note}`).join("\n")}
`;
}

/** What outcome writes check against: the scrubber, by its own interface. */
export interface ScrubberLike {
  scrub(text: unknown): string;
  leakReport(text: unknown): { secretHits: number; secretHitNames: string[] };
}

/**
 * Scrub, confirm no registered secret value remains, then write. Refuses (and
 * writes nothing) when one would remain; returns what was written.
 */
export function writeScrubbed(path: string, text: string, scrubber: ScrubberLike): string {
  const clean = scrubber.scrub(text);
  const leak = scrubber.leakReport(clean);
  if (leak.secretHits > 0)
    throw new Error(
      `refused to write ${path}: ${leak.secretHits} secret value(s) remain after scrubbing (${leak.secretHitNames.join(", ")})`,
    );
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, clean);
  return clean;
}
