// L9_META: layer=campaign, role=quality_dimension_vocabulary, status=active, version=1.0.0
/**
 * Locked quality-dimension vocabulary for the learning plane (design contract §7).
 * Deterministic measurements may carry real numbers; subjective aesthetics carry
 * verdicts only — numeric scores are never invented for them.
 */

export const QUALITY_DIMENSIONS = [
  "business.fact_accuracy",
  "architecture.route_coverage",
  "architecture.section_conformance",
  "content.requirement_coverage",
  "content.unsupported_claims",
  "seo.metadata",
  "seo.internal_links",
  "seo.intent_alignment",
  "conversion.primary_cta",
  "conversion.mobile_cta",
  "conversion.trust_visibility",
  "visual.hierarchy",
  "visual.legibility",
  "visual.spacing",
  "visual.coherence",
  "visual.brand_distinction",
  "responsive.overflow",
  "responsive.navigation",
  "responsive.touch_targets",
  "accessibility.contrast",
  "accessibility.structure",
  "performance.asset_weight",
  "runtime.broken_links",
  "runtime.asset_failures",
] as const;

export type QualityDimension = (typeof QUALITY_DIMENSIONS)[number];

export const QUALITY_VERDICTS = ["IMPROVED", "REGRESSED", "NON_REGRESSED"] as const;
export type QualityVerdict = (typeof QUALITY_VERDICTS)[number];

export const DIMENSION_STATUSES = ["PASS", "FAIL", "INCONCLUSIVE"] as const;
export type DimensionStatus = (typeof DIMENSION_STATUSES)[number];

/**
 * Why a dimension is INCONCLUSIVE: a check it needs did not run on some page or viewport, a check
 * ran and could not decide, or no evaluator exists and a person decides.
 */
export const INCONCLUSIVE_REASONS = ["not_run", "undecided", "person"] as const;
export type InconclusiveReason = (typeof INCONCLUSIVE_REASONS)[number];

export const CONFIDENCE_CLASSES = ["LOW", "MEDIUM", "HIGH"] as const;
export type ConfidenceClass = (typeof CONFIDENCE_CLASSES)[number];

/** Deterministic measurements permitted by the design source. */
export const DETERMINISTIC_MEASUREMENTS = [
  "contrast_ratio",
  "dom_depth",
  "cta_count",
  "scroll_depth",
  "lcp",
  "heading_count",
  "link_errors",
  "viewport_overflow_pixels",
  "asset_weight",
  "content_requirement_coverage",
] as const;
export type DeterministicMeasurement = (typeof DETERMINISTIC_MEASUREMENTS)[number];

const FAMILIES: Array<[string, string]> = [
  ["business", "business"],
  ["architecture", "architecture"],
  ["content", "content"],
  ["seo", "seo"],
  ["conversion", "conversion"],
  ["visual", "visual"],
  ["responsive", "responsive"],
  ["accessibility", "accessibility"],
  ["performance", "performance"],
  ["runtime", "runtime"],
];

/** Family prefix of a dimension key, e.g. "conversion" for conversion.primary_cta. */
export function dimensionFamily(dimension: string): string {
  const family = FAMILIES.find(
    ([prefix]) => dimension === prefix || dimension.startsWith(`${prefix}.`),
  );
  if (!family) throw new Error(`Unknown quality dimension family for: ${dimension}`);
  return family[1];
}

export function isQualityDimension(value: string): value is QualityDimension {
  return (QUALITY_DIMENSIONS as readonly string[]).includes(value);
}

export function assertQualityDimension(value: string): QualityDimension {
  if (!isQualityDimension(value)) throw new Error(`Not a locked quality dimension: ${value}`);
  return value;
}

/**
 * The rules a campaign's results were judged under. Results of two versions measure different
 * things, so they are never compared: a record without this field was written under version 1.
 *
 *   v1  Campaigns 6 to 14: every rendered-site failure counted as page overflow, nine required
 *       measures had no source, and trust visibility was an automatic gate
 *   v2  every check has its own dimension, a pass needs every page and viewport, a person judges
 *       trust, and the review check runs when nothing useful is left to change
 *   v3  every version, changed or not, needs a PASS on every required measure; checks count one
 *       finding per fault; a page must show the accepted content, and its title, description,
 *       labels and stylesheet text are held to it too; the brand mark must be visible in the
 *       rendered pixels and no section may be half empty, both required for review (design §9)
 */
export const CAMPAIGN_RULES_VERSION = "website-bot.campaign-rules/v3" as const;
export const FIRST_CAMPAIGN_RULES_VERSION = "website-bot.campaign-rules/v1" as const;

export const rulesVersionOf = (record: { rules_version?: string }): string =>
  record.rules_version ?? FIRST_CAMPAIGN_RULES_VERSION;

/** Throws when a record was judged under other rules than the current ones. */
export function assertCurrentRules(record: { rules_version?: string }, what: string): void {
  const version = rulesVersionOf(record);
  if (version !== CAMPAIGN_RULES_VERSION)
    throw new Error(
      `${what} was judged under ${version}; results of ${CAMPAIGN_RULES_VERSION} are never compared with it`,
    );
}

/**
 * Dimensions a person decides. No evaluator measures them, so they are never an automatic gate;
 * the review package asks about each one, with the screenshots.
 */
export const HUMAN_DECIDED_DIMENSIONS: readonly QualityDimension[] = [
  "conversion.trust_visibility",
];

export function isHumanDecidedDimension(dimension: QualityDimension): boolean {
  return HUMAN_DECIDED_DIMENSIONS.includes(dimension);
}

/** Hard-gate dimensions: their FAIL or INCONCLUSIVE state blocks REVIEWABLE. */
export const HARD_GATE_DIMENSIONS: readonly QualityDimension[] = [
  "business.fact_accuracy",
  "architecture.route_coverage",
  "architecture.section_conformance",
  "content.requirement_coverage",
  "content.unsupported_claims",
  "seo.metadata",
  "seo.internal_links",
  "seo.intent_alignment",
  "conversion.primary_cta",
  "conversion.mobile_cta",
  "accessibility.contrast",
  "accessibility.structure",
  "responsive.overflow",
  "responsive.navigation",
  "responsive.touch_targets",
  "runtime.broken_links",
  "runtime.asset_failures",
];

/**
 * Everything a reviewable version needs a PASS on. Visual hierarchy, legibility (text that is cut off
 * or covered) and the brand mark are required for review but do not stop a better candidate from
 * becoming the champion, so a campaign can improve a site that only a template change can repair.
 */
export const REVIEW_DIMENSIONS: readonly QualityDimension[] = [
  ...HARD_GATE_DIMENSIONS,
  "visual.hierarchy",
  "visual.legibility",
  "visual.brand_distinction",
];

export function isHardGateDimension(dimension: QualityDimension): boolean {
  return (HARD_GATE_DIMENSIONS as readonly string[]).includes(dimension);
}
