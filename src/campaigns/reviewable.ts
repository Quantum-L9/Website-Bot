// L9_META: layer=campaign, role=reviewable_gate, status=active, version=1.0.0
/**
 * The deterministic REVIEWABLE gate (design contract §9, rules v2).
 * A pure decision over QualityDimensionResult statuses, verdicts and campaign state.
 * An LLM never decides it. Identical inputs produce an identical output.
 *
 * Two dimensions reach a person instead of the gate: trust visibility, which no evaluator can
 * measure, and contrast nodes axe could not decide. Neither is a pass; the review package lists
 * both (review-package.ts).
 */

import { dimensionResultOf, isLeftToReviewer } from "./quality-delta-index.js";
import { assertCurrentRules, HARD_GATE_DIMENSIONS } from "./quality-dimensions.js";
import type {
  CampaignManifest,
  MutationLayer,
  QualityDeltaIndex,
  QualityDimension,
  QualityDimensionResult,
} from "./types.js";

export interface ReviewableInput {
  index: QualityDeltaIndex;
  /**
   * True for the campaign's own unmutated starting version (C0). Nothing exists to compare it
   * with, so its rule is absolute: every required check passes.
   */
  is_baseline?: boolean;
  build_passed: boolean;
  business_truth_passed: boolean;
  artifact_lineage_passed: boolean;
  blueprint_conformance_passed: boolean;
  seo_content_contract_passed: boolean;
  campaign_confidence_sufficient: boolean;
  champion_index?: QualityDeltaIndex | null;
}

/** One reason a version cannot be reviewed yet. */
export interface ReviewBlocker {
  /** The dimension, or the campaign-level input, that blocks. */
  subject: string;
  /** `unmeasured`: a required result is missing, so no change to the site could clear it. */
  kind: "failed" | "unmeasured" | "regressed";
  detail: string;
}

const ALLOWED_VERDICTS = new Set(["IMPROVED", "NON_REGRESSED"]);

function campaignBlockers(input: ReviewableInput): ReviewBlocker[] {
  return (
    [
      "build_passed",
      "business_truth_passed",
      "artifact_lineage_passed",
      "blueprint_conformance_passed",
      "seo_content_contract_passed",
      "campaign_confidence_sufficient",
    ] as const
  )
    .filter((key) => !input[key])
    .map((key) => ({ subject: key, kind: "failed", detail: `${key} is false` }));
}

/** A required dimension passes only with a PASS: a missing or undecided result is not one. */
function requiredBlocker(
  index: QualityDeltaIndex,
  dimension: QualityDimension,
): ReviewBlocker | null {
  const result = dimensionResultOf(index, dimension);
  if (!result) return { subject: dimension, kind: "unmeasured", detail: "no result" };
  if (result.status === "PASS" || isLeftToReviewer(result)) return null;
  if (result.status === "FAIL")
    return {
      subject: dimension,
      kind: "failed",
      detail: `${result.measurements.findings ?? "some"} finding(s)`,
    };
  return {
    subject: dimension,
    kind: "unmeasured",
    detail:
      result.inconclusive_reason === "undecided"
        ? "a check could not decide"
        : "a check did not run",
  };
}

/** Conversion clarity and visual hierarchy may not be worse than the version it started from. */
function comparisonBlockers(index: QualityDeltaIndex): ReviewBlocker[] {
  const blockers: ReviewBlocker[] = [];
  const compared = (subject: string, verdict: QualityDimensionResult["verdict_vs_baseline"]) => {
    if (verdict !== null && ALLOWED_VERDICTS.has(verdict)) return;
    blockers.push({
      subject,
      kind: verdict === null ? "unmeasured" : "regressed",
      detail: verdict === null ? "not compared with the starting version" : verdict,
    });
  };
  compared(
    "conversion clarity",
    bestVerdictOf(index, ["conversion.primary_cta", "conversion.mobile_cta"]),
  );
  compared(
    "visual.hierarchy",
    dimensionResultOf(index, "visual.hierarchy")?.verdict_vs_baseline ?? null,
  );
  return blockers;
}

/** candidate >= champion: no regression against it on any hard-gate dimension. */
function championBlockers(input: ReviewableInput): ReviewBlocker[] {
  const champion = input.champion_index;
  if (!champion) return [];
  assertCurrentRules(champion, `champion ${champion.candidate_id}`);
  return HARD_GATE_DIMENSIONS.filter(
    (dimension) =>
      dimensionResultOf(champion, dimension) &&
      dimensionResultOf(input.index, dimension)?.verdict_vs_champion === "REGRESSED",
  ).map((dimension) => ({
    subject: dimension,
    kind: "regressed",
    detail: `worse than champion ${champion.candidate_id}`,
  }));
}

/** Every reason the version cannot be reviewed, in a stable order; none means it is REVIEWABLE. */
export function reviewBlockers(input: ReviewableInput): ReviewBlocker[] {
  const { index } = input;
  assertCurrentRules(index, `candidate ${index.candidate_id}`);
  const required = HARD_GATE_DIMENSIONS.flatMap(
    (dimension) => requiredBlocker(index, dimension) ?? [],
  );
  const hierarchy = requiredBlocker(index, "visual.hierarchy");
  return [
    ...campaignBlockers(input),
    ...required,
    ...(input.is_baseline ? (hierarchy ? [hierarchy] : []) : comparisonBlockers(index)),
    ...championBlockers(input),
  ];
}

export function isReviewable(input: ReviewableInput): boolean {
  return reviewBlockers(input).length === 0;
}

/** Best (highest) verdict across a set of dimensions. */
function bestVerdictOf(
  index: QualityDeltaIndex,
  dimensions: QualityDimension[],
): QualityDimensionResult["verdict_vs_baseline"] {
  const rank: Record<string, number> = { REGRESSED: -1, NON_REGRESSED: 0, IMPROVED: 1 };
  let best: QualityDimensionResult["verdict_vs_baseline"] = null;
  for (const dimension of dimensions) {
    const verdict = dimensionResultOf(index, dimension)?.verdict_vs_baseline ?? null;
    if (verdict === null) continue;
    if (best === null || rank[verdict] > rank[best]) best = verdict;
  }
  return best;
}

/**
 * Exhaustion escalation (design contract §9): the best non-reviewable candidate
 * is never shown as a normal design review; the operator gets an escalation.
 */
export function buildExhaustionEscalation(args: {
  campaign: CampaignManifest;
  best_candidate_id: string;
  persistent_blocking_dimension: string | null;
  earliest_responsible_layer: MutationLayer | null;
}): {
  best_candidate: string;
  persistent_blocking_dimension: string | null;
  earliest_responsible_layer: MutationLayer | null;
  attempts: number;
  recommendation: string;
} {
  return {
    best_candidate: args.best_candidate_id,
    persistent_blocking_dimension: args.persistent_blocking_dimension,
    earliest_responsible_layer: args.earliest_responsible_layer,
    attempts: args.campaign.attempts.total_candidates,
    recommendation: "human architecture or design intervention",
  };
}
