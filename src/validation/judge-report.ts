// L9_META: layer=validation, role=judge_critique_report, status=active, version=1.0.0
//
// The critique every LLM judge writes per run (ADR-0021; Campaign 8 section
// 10a). A bare pass/fail carries too little to fix the site or to decide
// whether the gate is wrong, so a report names its producer, its subject and
// lineage, the verdict per trial and overall with how it was computed, every
// finding with location and evidence, the judge's uncertainty, what passed,
// and what happened to the report (L9-SIGNAL-001, -003, -004).
//
// A finding without a location or without evidence is kept and flagged as an
// unsupported opinion: never dropped, never counted as a located defect.
//
// What is written to evidence is the shared report, JudgeReportV1
// (l9.judge-report/v1, @quantum-l9/bot-interop 1.4.0), validated before it is
// written and when it is read. The JudgeCritique below is this bot's working
// form, in which a judge's run is assembled; toJudgeReport() is the one
// conversion between the two.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  assertJudgeReport,
  JUDGE_REPORT_SCHEMA,
  type JudgeFindingSeverity,
  type JudgeId,
  type JudgeLocation,
  type JudgeReportV1,
  type JudgeSettingValue,
  type JudgeSuggestedDirection,
  type JudgeVerdict as SharedJudgeVerdict,
  validateJudgeReport,
} from "@quantum-l9/bot-interop";
import type { JudgeEnforcement } from "./judge-enforcement.js";

export const JUDGE_CRITIQUE_SCHEMA = "website-bot.judge-critique/v1";
export type JudgeName = "blind_judge" | "visual_qa";
export type JudgeVerdict = "pass" | "fail" | "inconclusive" | "not_run" | "not_applicable";
export type FindingSeverity = "critical" | "major" | "minor" | "unknown";
export type SuggestedDirection =
  | "content"
  | "template_or_styling"
  | "spec"
  | "gate_rule"
  | "unknown";

const DIRECTIONS: readonly SuggestedDirection[] = [
  "content",
  "template_or_styling",
  "spec",
  "gate_rule",
];
const SEVERITIES: readonly FindingSeverity[] = ["critical", "major", "minor"];

export interface FindingLocation {
  route: string;
  viewport?: string;
  section?: string;
  selector?: string;
  /** Where on the screenshot, as the judge described it (e.g. "top", "hero, left"). */
  screenshot_region?: string;
  /** Visible text the finding is about, quoted. */
  quoted_text?: string;
  /** Screenshot the finding was observed on. */
  screenshot?: string;
}

export interface JudgeFinding {
  id: string;
  /** Trial the finding came from, when it came from one. */
  trial_id?: string;
  /** Criterion or dimension the finding is against. */
  criterion: string;
  location: FindingLocation;
  observed: string;
  why_it_fails: string;
  severity: FindingSeverity;
  /** The judge's own confidence, 0..1, when it stated one. */
  confidence: number | null;
  suggested_direction: SuggestedDirection;
  /** False when the judge gave no specific location or no evidence. */
  supported: boolean;
  unsupported_reason?: string;
}

export interface TrialVerdict {
  trial_id: string;
  route: string;
  viewport?: string;
  trial: number;
  verdict: JudgeVerdict;
  detail?: string;
}

export interface ArtifactDigest {
  kind:
    | "site_build"
    | "screenshot"
    | "baseline_screenshot"
    | "content_package"
    | "verifier_report"
    | "domain_spec";
  ref: string;
  sha256: string | null;
  route?: string;
  viewport?: string;
}

export interface JudgeCritique {
  schema: typeof JUDGE_CRITIQUE_SCHEMA;
  report_id: string;
  produced_at: string;
  producer: {
    judge: JudgeName;
    model: string | null;
    settings: Record<string, unknown>;
    prompt: { ref: string; sha256: string | null; version: string };
    trials_per_pair: number;
    enforcement: JudgeEnforcement;
  };
  subject: {
    build_id: string;
    client_id: string;
    routes: string[];
    viewports: string[];
    artifacts: ArtifactDigest[];
  };
  verdict: {
    overall: JudgeVerdict;
    per_trial: TrialVerdict[];
    /** How the overall verdict was computed from the trials. */
    computation: string;
    reasons: string[];
  };
  findings: JudgeFinding[];
  uncertainty: {
    trial_disagreement: Array<{ route: string; viewport?: string; verdicts: string[] }>;
    not_assessed: Array<{ route?: string; viewport?: string; what: string; why: string }>;
    notes: string[];
  };
  passes: Array<{ criterion: string; route?: string; viewport?: string; observed: string }>;
  /** What was received for a trial that produced no usable verdict (bounded excerpt). */
  received: Array<{ trial_id: string; excerpt: string | null; error?: string }>;
  disposition: {
    written_to: string;
    returned_to_caller: boolean;
    shown_to_operator: boolean;
    fed_to_repair: boolean;
    /** What the verdict did to the run under the enforcement setting. */
    effect: "run_continued" | "publication_refused" | "run_stopped" | "not_applicable";
    changed_as_result: string;
  };
}

/** Bounded excerpt of a received reply; the report holds evidence, not whole model output. */
export const RECEIVED_EXCERPT_CHARS = 600;
export function excerpt(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  return trimmed.length > RECEIVED_EXCERPT_CHARS
    ? `${trimmed.slice(0, RECEIVED_EXCERPT_CHARS)}…[truncated ${trimmed.length - RECEIVED_EXCERPT_CHARS} chars]`
    : trimmed;
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/** A judge's own confidence: a number in 0..1, else null. */
export function confidenceOf(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(number) && number >= 0 && number <= 1 ? number : null;
}

export function directionOf(value: unknown): SuggestedDirection {
  const normalized = text(value)
    ?.toLowerCase()
    .replaceAll(/[\s-]+/g, "_");
  if (normalized === "template" || normalized === "styling") return "template_or_styling";
  return DIRECTIONS.find((direction) => direction === normalized) ?? "unknown";
}

export function severityOf(value: unknown): FindingSeverity {
  return SEVERITIES.find((severity) => severity === value) ?? "unknown";
}

/** The fields a judge gave for one problem, before support is assessed. */
export interface RawFinding {
  criterion: string;
  route: string;
  viewport?: string;
  trial_id?: string;
  screenshot?: string;
  section?: unknown;
  selector?: unknown;
  region?: unknown;
  quoted_text?: unknown;
  observed?: unknown;
  why?: unknown;
  severity?: unknown;
  confidence?: unknown;
  direction?: unknown;
}

/**
 * One finding with its support assessed. Its route is always a location
 * (Campaign 8 section 10a, and the shared schema's rule); a finding the judge
 * gave no evidence for is an unsupported opinion.
 */
export function toFinding(raw: RawFinding, id: string): JudgeFinding {
  const location: FindingLocation = { route: raw.route };
  if (raw.viewport) location.viewport = raw.viewport;
  if (raw.screenshot) location.screenshot = raw.screenshot;
  const section = text(raw.section);
  const selector = text(raw.selector);
  const region = text(raw.region);
  const quoted = text(raw.quoted_text);
  if (section) location.section = section;
  if (selector) location.selector = selector;
  if (region) location.screenshot_region = region;
  if (quoted) location.quoted_text = quoted;
  const observed = text(raw.observed);
  const located = Boolean(raw.route);
  const missing = [located ? "" : "no location", observed ? "" : "no evidence"].filter(Boolean);
  return {
    id,
    ...(raw.trial_id ? { trial_id: raw.trial_id } : {}),
    criterion: raw.criterion,
    location,
    observed: observed ?? "",
    why_it_fails: text(raw.why) ?? "",
    severity: severityOf(raw.severity),
    confidence: confidenceOf(raw.confidence),
    suggested_direction: directionOf(raw.direction),
    supported: missing.length === 0,
    ...(missing.length
      ? { unsupported_reason: `unsupported opinion: ${missing.join(" and ")}` }
      : {}),
  };
}

export function sha256File(path: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex");
  } catch {
    return null;
  }
}

/** Where a build's critique from one judge lives (deterministic per build). */
export function critiquePath(assetRoot: string, judge: JudgeName): string {
  return join(assetRoot, "judge-reports", `${judge}.json`);
}

const JUDGE_IDS: Record<JudgeName, JudgeId> = {
  blind_judge: "website-bot.blind-judge",
  visual_qa: "website-bot.visual-qa",
};

const SHARED_DIRECTION: Record<SuggestedDirection, JudgeSuggestedDirection | undefined> = {
  content: "content",
  template_or_styling: "template",
  spec: "spec",
  gate_rule: "gate",
  unknown: undefined,
};

/** Where a finding is, in the shared shape: route, plus section, viewport, region and quoted text. */
function sharedLocation(location: FindingLocation): JudgeLocation {
  const section = [
    location.section,
    location.screenshot_region ? `region: ${location.screenshot_region}` : undefined,
    location.viewport ? `viewport: ${location.viewport}` : undefined,
  ]
    .filter(Boolean)
    .join("; ");
  return {
    route: location.route,
    ...(section ? { section } : {}),
    ...(location.selector ? { selector: location.selector } : {}),
    ...(location.quoted_text ? { quoted_span: location.quoted_text } : {}),
  };
}

const settingValue = (value: unknown): JudgeSettingValue =>
  value === null || ["string", "number", "boolean"].includes(typeof value)
    ? (value as JudgeSettingValue)
    : JSON.stringify(value);

/**
 * The shared JudgeReportV1 for one critique. Nothing is invented: where the
 * shared schema requires a value the judge did not give (severity,
 * confidence, direction), the stand-in is named in the finding's reason.
 */
export function toJudgeReport(critique: JudgeCritique): JudgeReportV1 {
  const trialNumber = new Map(
    critique.verdict.per_trial.map((trial, index) => [trial.trial_id, index + 1]),
  );
  const ran = critique.verdict.per_trial.length > 0;
  // A report with no trial did not run; "not applicable" is not_run with its reason.
  const overall: SharedJudgeVerdict =
    !ran || critique.verdict.overall === "not_applicable"
      ? "not_run"
      : critique.verdict.overall === "not_run"
        ? "not_run"
        : critique.verdict.overall;
  const findings: JudgeReportV1["findings"] = [];
  if (overall !== "not_run")
    for (const finding of critique.findings) {
      const trial = finding.trial_id ? trialNumber.get(finding.trial_id) : undefined;
      if (trial === undefined) continue;
      const stand_ins: string[] = [];
      let severity: JudgeFindingSeverity = "info";
      if (finding.severity === "unknown")
        stand_ins.push("the judge stated no severity (recorded as info)");
      else severity = finding.severity;
      let confidence = 0;
      if (finding.confidence === null)
        stand_ins.push("the judge stated no confidence (recorded as 0)");
      else confidence = finding.confidence;
      let direction = SHARED_DIRECTION[finding.suggested_direction];
      if (!direction) {
        direction = "template";
        stand_ins.push("the judge suggested no direction (recorded as template)");
      }
      const reason = [finding.why_it_fails || "the judge gave no reason", ...stand_ins].join("; ");
      findings.push({
        finding_id: finding.id,
        trial,
        criterion: finding.criterion,
        location: sharedLocation(finding.location),
        observed: finding.observed,
        reason,
        severity,
        confidence,
        suggested_direction: direction,
        unsupported_opinion: !finding.observed.trim(),
      });
    }
  // No bare verdict: a failing trial the judge gave no finding for still names
  // where it failed and why.
  for (const trial of critique.verdict.per_trial) {
    const number = trialNumber.get(trial.trial_id) ?? 0;
    if (overall === "not_run" || trial.verdict !== "fail") continue;
    if (findings.some((finding) => finding.trial === number)) continue;
    findings.push({
      finding_id: `${trial.trial_id}#verdict`,
      trial: number,
      criterion: "overall_verdict",
      location: sharedLocation({
        route: trial.route,
        ...(trial.viewport ? { viewport: trial.viewport } : {}),
      }),
      observed: trial.detail ?? `trial ${trial.trial} failed`,
      reason: "the judge failed this trial without naming a specific defect",
      severity: "info",
      confidence: 0,
      suggested_direction: "gate",
      unsupported_opinion: false,
    });
  }
  const notAssessed: JudgeReportV1["not_assessed"] = [
    ...critique.uncertainty.not_assessed.map((item) => ({
      what: [item.what, item.route, item.viewport].filter(Boolean).join(" "),
      reason: item.why,
    })),
    ...critique.received.map((item) => ({
      what: `trial ${trialNumber.get(item.trial_id) ?? "?"} (${item.trial_id}) verdict`,
      reason:
        item.excerpt === null
          ? `the evaluator call failed: ${item.error ?? "no reply"}`
          : `the reply was not a usable verdict (${item.error ?? "unusable"}); received: ${item.excerpt}`,
    })),
  ];
  if (overall === "inconclusive" && notAssessed.length === 0)
    notAssessed.push({ what: "overall verdict", reason: critique.verdict.computation });
  const artifacts = critique.subject.artifacts
    .filter((artifact) => artifact.sha256)
    .map((artifact) => ({
      artifact: [artifact.kind, artifact.route, artifact.viewport].filter(Boolean).join(":"),
      digest: String(artifact.sha256),
    }));
  const trialMap = critique.verdict.per_trial
    .map((trial) => `${trialNumber.get(trial.trial_id)}=${trial.trial_id}`)
    .join(", ");
  const description = [
    critique.verdict.computation,
    trialMap ? `Trials: ${trialMap}.` : "",
    critique.verdict.reasons.length ? `Reasons: ${critique.verdict.reasons.join(", ")}.` : "",
    ...critique.uncertainty.notes,
  ]
    .filter(Boolean)
    .join(" ");
  const settings: Record<string, JudgeSettingValue> = {
    enforcement: critique.producer.enforcement.mode,
    enforcement_source: critique.producer.enforcement.source,
    ...(critique.producer.enforcement.reason
      ? { enforcement_reason: critique.producer.enforcement.reason }
      : {}),
    trials_per_pair: critique.producer.trials_per_pair,
  };
  for (const [key, value] of Object.entries(critique.producer.settings))
    settings[key] = settingValue(value);
  const effect = critique.disposition.effect;
  return {
    schema: JUDGE_REPORT_SCHEMA,
    producer: {
      judge_id: JUDGE_IDS[critique.producer.judge],
      model: {
        provider: "deepseek",
        model: critique.producer.model ?? "none: no model was called",
        settings,
      },
      rubric_version: critique.producer.prompt.sha256
        ? `${critique.producer.prompt.version}+sha256:${critique.producer.prompt.sha256}`
        : critique.producer.prompt.version,
    },
    subject: {
      build_id: critique.subject.build_id,
      route: critique.subject.routes.length === 1 ? (critique.subject.routes[0] ?? null) : null,
      viewport:
        critique.subject.viewports.length === 1 ? (critique.subject.viewports[0] ?? null) : null,
      section: null,
      artifacts,
    },
    verdict: {
      overall,
      per_trial:
        overall === "not_run" && critique.verdict.overall !== "not_run" && !ran
          ? []
          : critique.verdict.per_trial.map((trial) => ({
              trial: trialNumber.get(trial.trial_id) ?? 0,
              verdict: trial.verdict === "not_applicable" ? "not_run" : trial.verdict,
            })),
      aggregation: {
        rule: critique.producer.judge === "visual_qa" ? "any_fail" : "other",
        description,
      },
      trial_disagreement: critique.uncertainty.trial_disagreement.length > 0,
    },
    findings,
    not_assessed: notAssessed,
    passes: critique.passes.map((pass) => ({
      criterion: pass.criterion,
      detail: pass.observed,
      ...(pass.route
        ? {
            location: sharedLocation({
              route: pass.route,
              ...(pass.viewport ? { viewport: pass.viewport } : {}),
            }),
          }
        : {}),
    })),
    disposition: {
      written_to_evidence: true,
      evidence_ref: critique.disposition.written_to,
      returned_to_caller: critique.disposition.returned_to_caller,
      shown_to_operator: critique.disposition.shown_to_operator,
      fed_to_repair: critique.disposition.fed_to_repair,
      changed_anything: effect === "publication_refused" || effect === "run_stopped",
      change_note: `${effect}: ${critique.disposition.changed_as_result}`,
    },
  };
}

/**
 * Convert, validate against the shared schema, and write. An invalid report
 * is a defect in this bot, never written (JUDGE_REPORT_INVALID is thrown).
 */
export function writeCritique(critique: JudgeCritique): JudgeReportV1 {
  const report = toJudgeReport(critique);
  assertJudgeReport(report);
  mkdirSync(dirname(resolve(critique.disposition.written_to)), { recursive: true });
  writeFileSync(critique.disposition.written_to, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
  return report;
}

/** A build's report from one judge, validated, or why it cannot be used. */
export function readCritique(
  path: string,
  expect: { judge: JudgeName; build_id: string },
): { report: JudgeReportV1 } | { problem: string } {
  if (!existsSync(path)) return { problem: "no report for this build" };
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    return { problem: "report is unreadable" };
  }
  const validation = validateJudgeReport(value);
  if (!validation.ok)
    return { problem: `report is not a valid ${JUDGE_REPORT_SCHEMA}: ${validation.errors[0]}` };
  const { report } = validation;
  if (report.producer.judge_id !== JUDGE_IDS[expect.judge])
    return { problem: "report is from another judge" };
  if (report.subject.build_id !== expect.build_id)
    return { problem: "report belongs to another build" };
  return { report };
}

/** Routes and viewports whose trials disagree. */
export function disagreements(
  trials: TrialVerdict[],
): JudgeCritique["uncertainty"]["trial_disagreement"] {
  const groups = new Map<string, TrialVerdict[]>();
  for (const trial of trials) {
    const key = `${trial.route}::${trial.viewport ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), trial]);
  }
  return [...groups.values()]
    .filter((group) => new Set(group.map((trial) => trial.verdict)).size > 1)
    .map((group) => ({
      route: group[0]?.route ?? "",
      ...(group[0]?.viewport ? { viewport: group[0].viewport } : {}),
      verdicts: group.map((trial) => `${trial.trial_id}=${trial.verdict}`),
    }));
}

/** A critique for a judge that produced no verdict at all: it did not run, or does not apply. */
export function emptyCritique(input: {
  judge: JudgeName;
  verdict: "not_run" | "not_applicable" | "inconclusive";
  reason: string;
  buildId: string;
  clientId: string;
  enforcement: JudgeEnforcement;
  writtenTo: string;
  effect: JudgeCritique["disposition"]["effect"];
  /** What the report is about (at least one digest): the build, or the spec when no build exists. */
  artifacts: ArtifactDigest[];
  routes?: string[];
  viewports?: string[];
  model?: string | null;
  received?: JudgeCritique["received"];
}): JudgeCritique {
  return {
    schema: JUDGE_CRITIQUE_SCHEMA,
    report_id: `${input.buildId}:${input.judge}`,
    produced_at: new Date().toISOString(),
    producer: {
      judge: input.judge,
      model: input.model ?? null,
      settings: {},
      prompt: { ref: "none: the judge was not asked", sha256: null, version: "none" },
      trials_per_pair: 0,
      enforcement: input.enforcement,
    },
    subject: {
      build_id: input.buildId,
      client_id: input.clientId,
      routes: input.routes ?? [],
      viewports: input.viewports ?? [],
      artifacts: input.artifacts,
    },
    verdict: {
      overall: input.verdict,
      per_trial: [],
      computation: `no trial ran: ${input.reason}`,
      reasons: [input.reason],
    },
    findings: [],
    uncertainty: {
      trial_disagreement: [],
      not_assessed: [{ what: "every route and viewport", why: input.reason }],
      notes: [],
    },
    passes: [],
    received: input.received ?? [],
    disposition: {
      written_to: input.writtenTo,
      returned_to_caller: true,
      shown_to_operator: false,
      fed_to_repair: false,
      effect: input.effect,
      changed_as_result: "nothing changed as a result",
    },
  };
}

/** Digest of a domain spec, the subject of a judge report when no build exists to judge. */
export function specArtifact(spec: unknown): ArtifactDigest {
  return {
    kind: "domain_spec",
    ref: "domain spec",
    sha256: createHash("sha256").update(JSON.stringify(spec)).digest("hex"),
  };
}
