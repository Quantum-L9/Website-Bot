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
// LOCAL TYPE: the shared schema is being added to packages/bot-interop
// (Campaign 8 lane X-1). Switch to it once X-1 merges.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
  kind: "site_build" | "screenshot" | "baseline_screenshot" | "content_package" | "verifier_report";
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
 * One finding with its support assessed. A route and viewport alone are not
 * a location: the judge must name a section, selector, region or quoted text.
 * Evidence is what was observed.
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
  const located = Boolean(section || selector || region || quoted);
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

export function writeCritique(critique: JudgeCritique): void {
  mkdirSync(dirname(resolve(critique.disposition.written_to)), { recursive: true });
  writeFileSync(critique.disposition.written_to, `${JSON.stringify(critique, null, 2)}\n`, "utf-8");
}

/** A build's critique from one judge, or why it cannot be used. */
export function readCritique(
  path: string,
  expect: { judge: JudgeName; build_id: string },
): { critique: JudgeCritique } | { problem: string } {
  if (!existsSync(path)) return { problem: "no report for this build" };
  let value: Partial<JudgeCritique>;
  try {
    value = JSON.parse(readFileSync(path, "utf-8")) as Partial<JudgeCritique>;
  } catch {
    return { problem: "report is unreadable" };
  }
  if (value.schema !== JUDGE_CRITIQUE_SCHEMA) return { problem: "report has an unknown schema" };
  if (value.producer?.judge !== expect.judge) return { problem: "report is from another judge" };
  if (value.subject?.build_id !== expect.build_id)
    return { problem: "report belongs to another build" };
  return { critique: value as JudgeCritique };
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
      artifacts: [],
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
