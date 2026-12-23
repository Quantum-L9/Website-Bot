// L9_META: layer=campaign, role=site_quality_dimension_mapper, status=active, version=1.0.0
/**
 * Maps what the deterministic evaluators measured on a built candidate onto the locked
 * learning-plane quality dimensions (Campaign 12). The evaluators are the repository's
 * existing ones plus the rendered-layout probe:
 *
 *   layout          src/validation/rendered-layout (geometry of the rendered page)
 *   site-quality    src/validation/site-quality (content, labels, images, FAQ)
 *   axe             scripts/c11/evidence.ts axe pass (WCAG 2.2 AA tags)
 *   discoverability scripts/c11/evidence.ts discoverability gate
 *   rendered-site   scripts/c11/evidence.ts rendered-site gate
 *
 * A dimension is measured only when every evaluator that covers it ran. A dimension no
 * evaluator covers, or one whose evaluator did not run, is INCONCLUSIVE with no verdict:
 * partial coverage is never reported as PASS (L9-VALIDATION-001, L9-UNKNOWN-001). Verdicts
 * compare finding counts per dimension against the baseline candidate and the champion.
 */

import type { MotionCheckId } from "../validation/motion-probe.js";
import type { LayoutCheckId, RenderedLayoutReport } from "../validation/rendered-layout/checks.js";
import type { CheckId, Direction, SiteQualityReport } from "../validation/site-quality/checks.js";
import { buildQualityDimensionResult } from "./quality-dimension-result.js";
import { isHardGateDimension, QUALITY_DIMENSIONS } from "./quality-dimensions.js";
import type {
  MutationLayer,
  QualityDimension,
  QualityDimensionResult,
  QualityVerdict,
} from "./types.js";

export const CAMPAIGN_OBSERVATION_SCHEMA = "website-bot.campaign-observation/v1" as const;

export const EVALUATOR_SOURCES = [
  "layout",
  "site-quality",
  "axe",
  "discoverability",
  "rendered-site",
  "motion",
] as const;
export type EvaluatorSource = (typeof EVALUATOR_SOURCES)[number];

export interface ObservedFinding {
  source: EvaluatorSource;
  check: string;
  severity: "fail" | "warn";
  route: string;
  viewport: string;
  selector: string;
  detail: string;
  dimension: QualityDimension;
  layer: MutationLayer;
  /**
   * How far past its limit the finding is, in px, where the check measures one (an empty
   * band's height over the limit, a label's overflow). Absent for findings without one.
   */
  excess_px?: number;
}

/** One candidate's normalized measurements: which evaluators ran, and what they found. */
export interface CandidateObservation {
  schema: typeof CAMPAIGN_OBSERVATION_SCHEMA;
  candidate_id: string;
  ran: Record<EvaluatorSource, boolean>;
  findings: ObservedFinding[];
  errors: string[];
}

export interface AxeRouteLike {
  route: string;
  viewport: string;
  status: string;
  violations: Array<{ id: string; nodes: Array<{ target: string }> }>;
}

/** The motion probe's report, as far as an observation reads it (src/validation/motion-probe.ts). */
export interface MotionLike {
  status: string;
  findings: Array<{
    check: MotionCheckId;
    route: string;
    viewport: string;
    section_index?: number;
    capability?: string;
    message: string;
  }>;
  errors: string[];
}

/** Campaign 14: what each motion finding measures; every one is repaired in presentation semantics. */
const MOTION_DIMENSION: Record<MotionCheckId, QualityDimension> = {
  "motion-static-plane": "visual.coherence",
  "motion-depth-order": "visual.coherence",
  "motion-hidden-content": "visual.legibility",
  "motion-incomplete": "visual.legibility",
  "motion-covers-cta": "conversion.primary_cta",
  "motion-layout-shift": "visual.coherence",
  "motion-under-reduced-motion": "accessibility.structure",
  "motion-fallback-differs": "visual.coherence",
  "motion-long-frames": "visual.coherence",
  "motion-exposed-edge": "visual.coherence",
};

export interface EvidenceLike {
  gates: { discoverability: string; rendered_site: string; axe: string };
  axe: AxeRouteLike[];
}

const LAYOUT_DIMENSION: Record<
  LayoutCheckId,
  { dimension: QualityDimension; layer: MutationLayer }
> = {
  "decorative-over-text": { dimension: "visual.legibility", layer: "TEMPLATE" },
  "overlay-over-text": { dimension: "visual.legibility", layer: "TEMPLATE" },
  "logo-clipped": { dimension: "visual.brand_distinction", layer: "TEMPLATE" },
  "vertical-gap-excess": { dimension: "visual.spacing", layer: "PRESENTATION" },
  "label-truncated": { dimension: "responsive.navigation", layer: "PRESENTATION" },
  "nav-label-is-site-name": { dimension: "responsive.navigation", layer: "TEMPLATE" },
  "font-not-shipped": { dimension: "visual.coherence", layer: "TEMPLATE" },
};

const SITE_QUALITY_DIMENSION: Record<CheckId, QualityDimension> = {
  "duplicate-paragraph": "content.requirement_coverage",
  "near-duplicate-paragraph": "content.requirement_coverage",
  "cross-page-duplicate-paragraph": "content.requirement_coverage",
  "cross-page-near-duplicate-paragraph": "content.requirement_coverage",
  "run-on-text": "content.requirement_coverage",
  "controls-as-body-copy": "content.requirement_coverage",
  "word-count-floor": "content.requirement_coverage",
  "nav-label-run-on": "responsive.navigation",
  "button-label-run-on": "responsive.navigation",
  "empty-control-label": "responsive.navigation",
  "empty-faq-answer": "seo.intent_alignment",
  "required-faq-missing": "seo.intent_alignment",
  "faq-jsonld-mismatch": "seo.intent_alignment",
  "internal-label-visible": "business.fact_accuracy",
  "template-artifact-visible": "business.fact_accuracy",
  "cross-client-literal": "business.fact_accuracy",
  "heading-equals-business-name": "accessibility.structure",
  "no-h1": "accessibility.structure",
  "empty-title": "seo.metadata",
  "empty-description": "seo.metadata",
  "duplicate-title": "seo.metadata",
  "duplicate-description": "seo.metadata",
  "image-missing-alt": "accessibility.structure",
  "image-missing-src": "runtime.asset_failures",
  "image-broken": "runtime.asset_failures",
  "image-oversized": "performance.asset_weight",
  "page-unrenderable": "runtime.broken_links",
};

const DIRECTION_LAYER: Record<Direction, MutationLayer> = {
  content: "CONTENT",
  template: "TEMPLATE",
  spec: "PRESENTATION",
  rule: "REPAIR",
};

/** Which evaluators must have run for a dimension to be measured. Absent: unmeasured. */
export const DIMENSION_SOURCES: Partial<Record<QualityDimension, readonly EvaluatorSource[]>> = {
  "visual.legibility": ["layout"],
  "visual.brand_distinction": ["layout"],
  "visual.spacing": ["layout"],
  "visual.coherence": ["layout"],
  "responsive.navigation": ["layout", "site-quality"],
  "responsive.overflow": ["rendered-site"],
  "content.requirement_coverage": ["site-quality"],
  "business.fact_accuracy": ["site-quality"],
  "seo.intent_alignment": ["site-quality"],
  "seo.metadata": ["discoverability"],
  "accessibility.structure": ["site-quality", "axe"],
  "accessibility.contrast": ["axe"],
  "runtime.asset_failures": ["site-quality"],
  "runtime.broken_links": ["site-quality"],
  "performance.asset_weight": ["site-quality"],
};

const ranStatus = (status: string | undefined): boolean => status === "PASS" || status === "FAIL";

/** Normalizes the evaluator reports of one candidate into its observation. */
export function observeCandidate(input: {
  candidate_id: string;
  layout: RenderedLayoutReport | null;
  siteQuality: SiteQualityReport | null;
  evidence: EvidenceLike | null;
  /** Campaign 14: the motion probe; absent for a candidate measured before it existed. */
  motion?: MotionLike | null;
}): CandidateObservation {
  const findings: ObservedFinding[] = [];
  const errors: string[] = [];
  const { layout, siteQuality, evidence } = input;
  const motion = input.motion ?? null;
  if (motion) {
    errors.push(...motion.errors.map((error) => `motion: ${error}`));
    for (const finding of motion.findings)
      findings.push({
        source: "motion",
        check: finding.check,
        severity: "fail",
        route: finding.route,
        viewport: finding.viewport,
        selector:
          finding.section_index === undefined
            ? ""
            : `section:${finding.section_index} capability-${finding.capability ?? ""}`,
        detail: finding.message,
        dimension: MOTION_DIMENSION[finding.check],
        layer: "PRESENTATION",
      });
  }
  if (layout) {
    errors.push(...layout.errors.map((error) => `layout: ${error}`));
    for (const finding of layout.findings) {
      const mapped = LAYOUT_DIMENSION[finding.check];
      findings.push({
        source: "layout",
        check: finding.check,
        severity: finding.severity,
        route: finding.route,
        viewport: finding.viewport,
        selector: finding.selector,
        detail: finding.detail,
        ...mapped,
        ...excessOf(finding.measurements),
      });
    }
  }
  if (siteQuality) {
    errors.push(...siteQuality.errors.map((error) => `site-quality: ${error}`));
    for (const finding of siteQuality.findings)
      findings.push({
        source: "site-quality",
        check: finding.check,
        severity: finding.severity,
        route: finding.location.route,
        viewport: "all",
        selector: finding.location.selector ?? "",
        detail: finding.detail,
        dimension: SITE_QUALITY_DIMENSION[finding.check],
        layer: DIRECTION_LAYER[finding.direction],
      });
  }
  if (evidence) {
    for (const route of evidence.axe)
      for (const violation of route.violations)
        findings.push({
          source: "axe",
          check: `axe:${violation.id}`,
          severity: "fail",
          route: route.route,
          viewport: route.viewport,
          selector: violation.nodes[0]?.target ?? "",
          detail: `${violation.id} on ${violation.nodes.length} node(s)`,
          dimension:
            violation.id === "color-contrast"
              ? "accessibility.contrast"
              : "accessibility.structure",
          layer: "TEMPLATE",
        });
    const gateFinding = (
      source: EvaluatorSource,
      dimension: QualityDimension,
      status: string,
    ): void => {
      if (status === "FAIL")
        findings.push({
          source,
          check: `${source}-gate`,
          severity: "fail",
          route: "*",
          viewport: "all",
          selector: "",
          detail: `${source} gate FAIL`,
          dimension,
          layer: "TEMPLATE",
        });
    };
    gateFinding("discoverability", "seo.metadata", evidence.gates.discoverability);
    gateFinding("rendered-site", "responsive.overflow", evidence.gates.rendered_site);
  }
  findings.sort(
    (a, b) =>
      a.dimension.localeCompare(b.dimension) ||
      a.check.localeCompare(b.check) ||
      a.route.localeCompare(b.route) ||
      a.viewport.localeCompare(b.viewport) ||
      a.selector.localeCompare(b.selector),
  );
  return {
    schema: CAMPAIGN_OBSERVATION_SCHEMA,
    candidate_id: input.candidate_id,
    ran: {
      layout: layout ? ranStatus(layout.status) : false,
      "site-quality": siteQuality
        ? siteQuality.status !== "BLOCKED" && siteQuality.errors.length === 0
        : false,
      axe: evidence ? ranStatus(evidence.gates.axe) : false,
      discoverability: evidence ? ranStatus(evidence.gates.discoverability) : false,
      "rendered-site": evidence ? ranStatus(evidence.gates.rendered_site) : false,
      motion: motion
        ? ["PASS", "FAIL", "NO_SCENES"].includes(motion.status) && motion.errors.length === 0
        : false,
    },
    findings,
    errors,
  };
}

export function isMeasured(
  observation: CandidateObservation,
  dimension: QualityDimension,
): boolean {
  const sources = DIMENSION_SOURCES[dimension];
  return sources?.every((source) => observation.ran[source]) ?? false;
}

export function findingsFor(
  observation: CandidateObservation,
  dimension: QualityDimension,
): ObservedFinding[] {
  return observation.findings.filter((finding) => finding.dimension === dimension);
}

/** The measured overrun of a layout finding: gap over its limit, label over its box. */
function excessOf(measurements: Record<string, number>): { excess_px?: number } {
  const over = (value: number | undefined, limit: number | undefined) =>
    value !== undefined && limit !== undefined ? Math.max(0, value - limit) : undefined;
  const excess =
    over(measurements.gap_px, measurements.limit_px) ??
    over(measurements.scroll_width_px, measurements.client_width_px);
  return excess === undefined ? {} : { excess_px: Math.round(excess) };
}

/**
 * Smallest change in total overrun, in px, that counts as a material change when the
 * number of findings is unchanged. Below it, sub-pixel and rounding noise.
 */
export const MATERIAL_EXCESS_PX = 8;

const excessTotal = (findings: readonly ObservedFinding[]): number =>
  findings.reduce((sum, finding) => sum + (finding.excess_px ?? 0), 0);

/**
 * Fewer findings is better. With the same number, a materially smaller total overrun is
 * better: every band already over its limit growing taller is a regression a count
 * cannot see (Campaign 12's inferior-candidate witness).
 */
function compare(
  current: readonly ObservedFinding[],
  reference: readonly ObservedFinding[],
): QualityVerdict {
  if (current.length < reference.length) return "IMPROVED";
  if (current.length > reference.length) return "REGRESSED";
  const delta = excessTotal(current) - excessTotal(reference);
  if (delta <= -MATERIAL_EXCESS_PX) return "IMPROVED";
  if (delta >= MATERIAL_EXCESS_PX) return "REGRESSED";
  return "NON_REGRESSED";
}

/**
 * Every locked dimension for one candidate. Verdicts are against the baseline (C0) and,
 * when one exists and is not the candidate itself, the champion; the baseline compared
 * with itself carries no verdict.
 */
export function dimensionResultsFor(args: {
  campaign_id: string;
  current: CandidateObservation;
  baseline: CandidateObservation | null;
  champion: CandidateObservation | null;
  evidence_refs?: string[];
}): QualityDimensionResult[] {
  const { current, baseline, champion } = args;
  const useBaseline = baseline && baseline.candidate_id !== current.candidate_id ? baseline : null;
  const useChampion = champion && champion.candidate_id !== current.candidate_id ? champion : null;
  return QUALITY_DIMENSIONS.map((dimension) => {
    const hard = isHardGateDimension(dimension);
    if (!isMeasured(current, dimension))
      return buildQualityDimensionResult({
        dimension,
        candidate_id: current.candidate_id,
        campaign_id: args.campaign_id,
        hard_gate: hard,
        status: "INCONCLUSIVE",
        confidence: "LOW",
        responsible_layer: "PRESENTATION",
      });
    const found = findingsFor(current, dimension);
    const verdictAgainst = (reference: CandidateObservation | null): QualityVerdict | null =>
      reference && isMeasured(reference, dimension)
        ? compare(found, findingsFor(reference, dimension))
        : null;
    return buildQualityDimensionResult({
      dimension,
      candidate_id: current.candidate_id,
      campaign_id: args.campaign_id,
      evidence: {
        baseline: useBaseline?.candidate_id ?? null,
        champion: useChampion?.candidate_id ?? null,
        challenger: current.candidate_id,
      },
      verdict_vs_baseline: verdictAgainst(useBaseline),
      verdict_vs_champion: verdictAgainst(useChampion),
      hard_gate: hard,
      responsible_layer: found[0]?.layer ?? "PRESENTATION",
      confidence: "HIGH",
      measurements: {
        findings: found.length,
        fail: found.filter((finding) => finding.severity === "fail").length,
        warn: found.filter((finding) => finding.severity === "warn").length,
        excess_px: excessTotal(found),
      },
      status: found.length > 0 ? "FAIL" : "PASS",
      evidence_refs: args.evidence_refs,
    });
  });
}
