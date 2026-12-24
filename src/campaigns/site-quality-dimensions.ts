// L9_META: layer=campaign, role=site_quality_dimension_mapper, status=active, version=1.0.0
/**
 * Maps what the deterministic evaluators measured on a built candidate onto the locked
 * learning-plane quality dimensions (Campaign 12). The evaluators are the repository's
 * existing ones plus the rendered-layout and page-acceptance probes:
 *
 *   layout          src/validation/rendered-layout (geometry of the rendered page)
 *   site-quality    src/validation/site-quality (content, labels, images, FAQ)
 *   axe             src/validation/axe.ts, through scripts/c11/evidence.ts (WCAG 2.2 AA tags)
 *   discoverability scripts/c11/evidence.ts discoverability gate
 *   rendered-site   scripts/c11/evidence.ts rendered-site gate, each check on its own dimension
 *   motion          src/validation/motion-probe.ts
 *   acceptance      src/validation/page-acceptance.ts (call to action, headings, copy)
 *
 * REQUIRED_CHECKS names the checks a dimension needs. The dimension passes only when every one of
 * them ran, and decided, on every page and viewport of the site: a check that did not run and a
 * check that could not decide are gaps, and a gap is never reported as PASS (L9-VALIDATION-001,
 * L9-UNKNOWN-001). A finding is a FAIL whatever else is missing. Verdicts compare finding counts
 * per dimension against the baseline candidate and the champion, and only between two complete
 * measurements.
 */

import {
  type AxeRouteDetail,
  type AxeUndecidedNode,
  CONTRAST_RULE,
  type AxeRouteResult as FullAxeRoute,
} from "../validation/axe.js";
import type { MotionCheckId } from "../validation/motion-probe.js";
import type { PageAcceptanceCheckId, PageAcceptanceRow } from "../validation/page-acceptance.js";
import type { LayoutCheckId, RenderedLayoutReport } from "../validation/rendered-layout/checks.js";
import { DEFAULT_RENDER_VIEWPORTS, type RenderCheck } from "../validation/rendered-site.js";
import type { CheckId, Direction, SiteQualityReport } from "../validation/site-quality/checks.js";
import { buildQualityDimensionResult } from "./quality-dimension-result.js";
import {
  isHardGateDimension,
  isHumanDecidedDimension,
  QUALITY_DIMENSIONS,
} from "./quality-dimensions.js";
import type {
  InconclusiveReason,
  MutationLayer,
  QualityDimension,
  QualityDimensionResult,
  QualityVerdict,
} from "./types.js";

/** v2: gaps per dimension; a v1 observation filed checks differently and is not comparable. */
export const CAMPAIGN_OBSERVATION_SCHEMA = "website-bot.campaign-observation/v2" as const;

export const EVALUATOR_SOURCES = [
  "layout",
  "site-quality",
  "axe",
  "discoverability",
  "rendered-site",
  "motion",
  "acceptance",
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

/** A check a dimension needs that has no answer for one page and viewport. */
export interface MeasurementGap {
  source: EvaluatorSource;
  check: string;
  route: string;
  viewport: string;
  reason: Extract<InconclusiveReason, "not_run" | "undecided">;
  detail: string;
}

/** One candidate's normalized measurements: which evaluators ran, and what they found. */
export interface CandidateObservation {
  schema: typeof CAMPAIGN_OBSERVATION_SCHEMA;
  candidate_id: string;
  /** The pages and viewports the version was to be measured on. */
  expected: { routes: string[]; viewports: string[] };
  ran: Record<EvaluatorSource, boolean>;
  findings: ObservedFinding[];
  /** What is missing per dimension; a dimension without an entry was measured completely. */
  gaps: Partial<Record<QualityDimension, MeasurementGap[]>>;
  /** Contrast nodes axe could not decide, with place and colours, for a person. */
  undecided_contrast: AxeUndecidedNode[];
  errors: string[];
}

export type AxeRouteLike = Pick<FullAxeRoute, "route" | "viewport" | "status" | "error"> & {
  violations: Array<{ id: string; nodes: Array<{ target: string }> }>;
};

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
  /** The pages it rendered. */
  routes: Array<{ route: string; viewport: { name: string } }>;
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

/** The rendered-site report, as far as an observation reads it. */
export interface RenderedSiteLike {
  site_checks: RenderCheck[];
  routes: Array<{
    route: string;
    viewport: string;
    checks: RenderCheck[];
    external_requests?: string[];
  }>;
}

export interface EvidenceLike {
  gates: { discoverability: string; rendered_site: string; axe: string };
  axe: AxeRouteLike[];
  /** What axe decided per rule; without it no rule can be shown to have run. */
  axe_detail?: AxeRouteDetail[];
  rendered_site?: RenderedSiteLike | null;
  discoverability?: Array<{ check_id: string; subject: string; status: string; detail: string }>;
}

/**
 * Every check of the rendered-site validator (src/validation/rendered-site.ts), each on the
 * dimension it measures. A new check there needs a line here: an unknown name stops the campaign.
 */
export const RENDERED_SITE_DIMENSION: Readonly<Record<string, QualityDimension>> = {
  route_returns_success: "architecture.route_coverage",
  route_exists_in_dist: "architecture.route_coverage",
  route_renders: "architecture.route_coverage",
  blueprint_section_order: "architecture.section_conformance",
  final_content_present: "content.requirement_coverage",
  title_present: "seo.metadata",
  meta_description: "seo.metadata",
  canonical_tag: "seo.metadata",
  structured_data_parses: "seo.metadata",
  noindex_route: "seo.metadata",
  robots_txt: "seo.metadata",
  sitemap_index: "seo.metadata",
  required_internal_links: "seo.internal_links",
  site_links: "seo.internal_links",
  internal_links_resolve: "runtime.broken_links",
  images_loaded: "runtime.asset_failures",
  required_images_visible: "runtime.asset_failures",
  no_console_errors: "runtime.asset_failures",
  no_failed_requests: "runtime.asset_failures",
  csp_violations: "runtime.asset_failures",
  single_h1: "accessibility.structure",
  main_landmark: "accessibility.structure",
  images_have_alt: "accessibility.structure",
  navigation_present: "responsive.navigation",
  no_horizontal_overflow: "responsive.overflow",
  // An element past the screen's edge overflows it, whether or not the page then scrolls.
  critical_elements_in_viewport: "responsive.overflow",
  headings_not_clipped: "visual.legibility",
  visual_facts_collected: "visual.legibility",
  // cta_not_obstructed is the one check whose dimension depends on the viewport (ctaDimension).
};

const ACCEPTANCE_DIMENSION: Record<
  Exclude<PageAcceptanceCheckId, "primary_action">,
  { dimension: QualityDimension; layer: MutationLayer }
> = {
  heading_hierarchy: { dimension: "visual.hierarchy", layer: "TEMPLATE" },
  visible_copy: { dimension: "content.unsupported_claims", layer: "CONTENT" },
  content_present: { dimension: "content.requirement_coverage", layer: "TEMPLATE" },
};

const MOBILE = "mobile";
/** A call to action is judged for the screen it is on. */
const ctaDimension = (viewport: string): QualityDimension =>
  viewport === MOBILE ? "conversion.mobile_cta" : "conversion.primary_cta";

const AXE_RULE_DIMENSION: Readonly<Record<string, QualityDimension>> = {
  [CONTRAST_RULE]: "accessibility.contrast",
  "target-size": "responsive.touch_targets",
};
/** Every other axe rule judges the page's structure. */
const axeDimension = (rule: string): QualityDimension =>
  AXE_RULE_DIMENSION[rule] ?? "accessibility.structure";

/** The discoverability checks that prove the site has its pages; the others judge its metadata. */
const DISCOVERABILITY_DIMENSION: Readonly<Record<string, QualityDimension>> = {
  "sitemap.exact_indexable_set": "architecture.route_coverage",
  "page.public_200": "architecture.route_coverage",
};

const LAYOUT_DIMENSION: Record<
  LayoutCheckId,
  { dimension: QualityDimension; layer: MutationLayer }
> = {
  "decorative-over-text": { dimension: "visual.legibility", layer: "TEMPLATE" },
  "overlay-over-text": { dimension: "visual.legibility", layer: "TEMPLATE" },
  "content-lost": { dimension: "visual.legibility", layer: "TEMPLATE" },
  "logo-clipped": { dimension: "visual.brand_distinction", layer: "TEMPLATE" },
  "brand-mark-invisible": { dimension: "visual.brand_distinction", layer: "TEMPLATE" },
  "half-empty-section": { dimension: "visual.hierarchy", layer: "TEMPLATE" },
  "vertical-gap-excess": { dimension: "visual.spacing", layer: "PRESENTATION" },
  "label-truncated": { dimension: "responsive.navigation", layer: "PRESENTATION" },
  "navigation-off-screen": { dimension: "responsive.navigation", layer: "TEMPLATE" },
  "action-off-screen": { dimension: "responsive.overflow", layer: "TEMPLATE" },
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

/** One check a dimension needs, on every page and viewport unless it names one viewport or none. */
export interface RequiredCheck {
  source: EvaluatorSource;
  /** Absent: the evaluator as a whole, which reports findings rather than one row per check. */
  check?: string;
  viewport?: string;
  /** The check is asked once for the whole site. */
  site?: true;
}

const all = (source: EvaluatorSource): RequiredCheck => ({ source });
const rendered = (...checks: string[]): RequiredCheck[] =>
  checks.map((check) => ({ source: "rendered-site", check }));
const cta = (viewport: string): RequiredCheck[] => [
  { source: "acceptance", check: "primary_action", viewport },
  { source: "rendered-site", check: "cta_not_obstructed", viewport },
  all("motion"),
];

/** What a dimension needs to be measured. A dimension that is absent has no evaluator. */
export const REQUIRED_CHECKS: Partial<Record<QualityDimension, readonly RequiredCheck[]>> = {
  "visual.legibility": [all("layout"), all("motion"), ...rendered("headings_not_clipped")],
  "visual.brand_distinction": [all("layout"), { source: "layout", check: "brand-mark-invisible" }],
  "visual.spacing": [all("layout")],
  "visual.coherence": [all("layout"), all("motion")],
  "visual.hierarchy": [
    { source: "acceptance", check: "heading_hierarchy" },
    { source: "layout", check: "half-empty-section" },
  ],
  "responsive.navigation": [
    all("layout"),
    { source: "layout", check: "navigation-off-screen" },
    all("site-quality"),
    ...rendered("navigation_present"),
  ],
  "responsive.overflow": [
    ...rendered("no_horizontal_overflow", "critical_elements_in_viewport"),
    { source: "layout", check: "action-off-screen" },
  ],
  "responsive.touch_targets": [{ source: "axe", check: "target-size" }],
  "architecture.route_coverage": [
    ...rendered("route_returns_success", "route_exists_in_dist"),
    { source: "discoverability", check: "sitemap.exact_indexable_set", site: true },
  ],
  "architecture.section_conformance": rendered("blueprint_section_order"),
  "content.requirement_coverage": [
    all("site-quality"),
    { source: "acceptance", check: "content_present" },
    ...rendered("final_content_present"),
  ],
  "content.unsupported_claims": [{ source: "acceptance", check: "visible_copy" }],
  "business.fact_accuracy": [all("site-quality")],
  "seo.intent_alignment": [all("site-quality")],
  "seo.metadata": [
    all("discoverability"),
    all("site-quality"),
    ...rendered("title_present", "meta_description", "canonical_tag", "structured_data_parses"),
  ],
  "seo.internal_links": rendered("required_internal_links"),
  "conversion.primary_cta": cta("desktop"),
  "conversion.mobile_cta": cta(MOBILE),
  "accessibility.structure": [
    all("site-quality"),
    all("axe"),
    all("motion"),
    ...rendered("single_h1", "main_landmark", "images_have_alt"),
  ],
  "accessibility.contrast": [{ source: "axe", check: CONTRAST_RULE }],
  "runtime.asset_failures": [
    all("site-quality"),
    ...rendered("images_loaded", "no_failed_requests", "no_console_errors", "csp_violations"),
  ],
  "runtime.broken_links": [all("site-quality"), ...rendered("internal_links_resolve")],
  "performance.asset_weight": [all("site-quality")],
};

const ranStatus = (status: string | undefined): boolean => status === "PASS" || status === "FAIL";

export interface ObservationInput {
  candidate_id: string;
  /** Every page and viewport of the site; a check must have an answer for each. */
  expected: { routes: readonly string[]; viewports?: readonly string[] };
  layout: RenderedLayoutReport | null;
  siteQuality: SiteQualityReport | null;
  evidence: EvidenceLike | null;
  motion?: MotionLike | null;
  acceptance?: { rows: PageAcceptanceRow[]; errors: string[] } | null;
}

/** Routes are written with and without a trailing slash by different evaluators. */
const sameRoute = (route: string): string =>
  route.length > 1 && route.endsWith("/") ? route.slice(0, -1) : route;

type Answer = { status: "decided" | "undecided"; detail: string };

/** What each check answered, keyed by source, check, page and viewport. */
class Answers {
  private readonly rows = new Map<string, Answer>();
  private static key(source: string, check: string, route: string, viewport: string): string {
    return [source, check, sameRoute(route), viewport].join("\u0000");
  }
  add(
    source: EvaluatorSource,
    check: string,
    route: string,
    viewport: string,
    status: Answer["status"],
    detail = "",
  ): void {
    this.rows.set(Answers.key(source, check, route, viewport), { status, detail });
  }
  get(source: string, check: string, route: string, viewport: string): Answer | undefined {
    return this.rows.get(Answers.key(source, check, route, viewport));
  }
}

/** The name an evaluator that answers as a whole is recorded under. */
const WHOLE = "*";

function gapsOf(
  answers: Answers,
  ran: Record<EvaluatorSource, boolean>,
  expected: { routes: readonly string[]; viewports: readonly string[] },
): CandidateObservation["gaps"] {
  const gaps: CandidateObservation["gaps"] = {};
  for (const [dimension, checks] of Object.entries(REQUIRED_CHECKS) as Array<
    [QualityDimension, readonly RequiredCheck[]]
  >) {
    const missing: MeasurementGap[] = [];
    for (const required of checks) {
      const check = required.check ?? WHOLE;
      const places = required.site
        ? [{ route: WHOLE, viewport: WHOLE }]
        : expected.routes.flatMap((route) =>
            expected.viewports
              .filter((viewport) => !required.viewport || viewport === required.viewport)
              .map((viewport) => ({ route, viewport })),
          );
      // No page to ask about, or an evaluator that did not finish: nothing it says is complete.
      if (places.length === 0 || !ran[required.source]) {
        missing.push({
          source: required.source,
          check,
          route: WHOLE,
          viewport: required.viewport ?? WHOLE,
          reason: "not_run",
          detail: `${required.source} did not run`,
        });
        continue;
      }
      for (const { route, viewport } of places) {
        const answer = answers.get(required.source, check, route, viewport);
        if (answer?.status === "decided") continue;
        missing.push({
          source: required.source,
          check,
          route,
          viewport,
          reason: answer ? "undecided" : "not_run",
          detail: answer?.detail || `${required.source} gave no answer`,
        });
      }
    }
    if (missing.length > 0) gaps[dimension] = missing;
  }
  return gaps;
}

/**
 * A rendered-site check that could not decide leaves its dimension open, also where the dimension does
 * not name it: what is known to be unknown is never a pass.
 */
function withUndecidedRows(
  gaps: CandidateObservation["gaps"],
  evidence: EvidenceLike | null,
): CandidateObservation["gaps"] {
  const report = evidence?.rendered_site;
  if (!report) return gaps;
  const rows = [
    ...report.site_checks.map((check) => ({ check, route: WHOLE, viewport: WHOLE })),
    ...report.routes.flatMap(({ checks, route, viewport }) =>
      checks.map((check) => ({ check, route, viewport })),
    ),
  ];
  for (const { check, route, viewport } of rows) {
    if (check.status !== "UNKNOWN") continue;
    const dimension = renderedDimension(check.name, viewport);
    const known = gaps[dimension] ?? [];
    if (
      known.some(
        (gap) =>
          gap.source === "rendered-site" &&
          gap.check === check.name &&
          sameRoute(gap.route) === sameRoute(route) &&
          gap.viewport === viewport,
      )
    )
      continue;
    gaps[dimension] = [
      ...known,
      {
        source: "rendered-site",
        check: check.name,
        route,
        viewport,
        reason: "undecided",
        detail: check.detail,
      },
    ];
  }
  return gaps;
}

/** Normalizes the evaluator reports of one candidate into its observation. */
export function observeCandidate(input: ObservationInput): CandidateObservation {
  const findings: ObservedFinding[] = [];
  const errors: string[] = [];
  const answers = new Answers();
  const { layout, siteQuality, evidence } = input;
  const motion = input.motion ?? null;
  const acceptance = input.acceptance ?? null;
  const expected = {
    routes: input.expected.routes,
    viewports: input.expected.viewports ?? DEFAULT_RENDER_VIEWPORTS.map(({ name }) => name),
  };
  const everywhere = (
    source: EvaluatorSource,
    routes: readonly string[],
    viewports?: string[],
    checks: readonly string[] = [],
  ) => {
    for (const route of routes)
      for (const viewport of viewports ?? expected.viewports)
        for (const check of [WHOLE, ...checks])
          answers.add(source, check, route, viewport, "decided");
  };

  if (motion) {
    errors.push(...motion.errors.map((error) => `motion: ${error}`));
    for (const { route, viewport } of motion.routes)
      answers.add("motion", WHOLE, route, viewport.name, "decided");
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
        dimension:
          finding.check === "motion-covers-cta"
            ? ctaDimension(finding.viewport)
            : MOTION_DIMENSION[finding.check],
        layer: "PRESENTATION",
      });
  }
  if (layout) {
    errors.push(...layout.errors.map((error) => `layout: ${error}`));
    // A report counts every check it made: one made before a check existed does not name it.
    everywhere("layout", layout.routes, layout.viewports, Object.keys(layout.counts));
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
    everywhere(
      "site-quality",
      siteQuality.pages.map((page) => page.path),
    );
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
  if (acceptance) {
    errors.push(...acceptance.errors.map((error) => `acceptance: ${error}`));
    for (const row of acceptance.rows) {
      const status = row.status === "UNDECIDED" ? "undecided" : "decided";
      answers.add("acceptance", row.check, row.route, row.viewport, status, row.detail);
      if (row.status !== "FAIL") continue;
      for (const detail of faultsOf(row))
        findings.push({
          source: "acceptance",
          check: row.check,
          severity: "fail",
          route: row.route,
          viewport: row.viewport,
          selector: "",
          detail,
          ...(row.check === "primary_action"
            ? { dimension: ctaDimension(row.viewport), layer: "TEMPLATE" }
            : ACCEPTANCE_DIMENSION[row.check]),
        });
    }
  }
  if (evidence) {
    observeAxe(evidence, answers, findings, errors);
    observeRenderedSite(evidence, answers, findings);
    observeDiscoverability(evidence, answers, findings, everywhere, expected.routes);
  }
  // An evaluator that says FAIL and names no failure still failed: one nobody can place.
  const contradicts = (source: EvaluatorSource, status: string | undefined): boolean =>
    status === "FAIL" &&
    !findings.some((entry) => entry.source === source && entry.severity === "fail");
  for (const [source, status, dimension] of [
    ["rendered-site", evidence?.gates.rendered_site, "architecture.route_coverage"],
    ["axe", evidence?.gates.axe, "accessibility.structure"],
    ["layout", layout?.status, "visual.legibility"],
    ["site-quality", siteQuality?.status, "business.fact_accuracy"],
    ["motion", motion?.status, "visual.legibility"],
  ] as const)
    if (contradicts(source, status)) findings.push(gateFinding(source, dimension));
  findings.sort(
    (a, b) =>
      a.dimension.localeCompare(b.dimension) ||
      a.check.localeCompare(b.check) ||
      a.route.localeCompare(b.route) ||
      a.viewport.localeCompare(b.viewport) ||
      a.selector.localeCompare(b.selector) ||
      a.detail.localeCompare(b.detail),
  );
  const ran: Record<EvaluatorSource, boolean> = {
    layout: layout ? ranStatus(layout.status) : false,
    "site-quality": siteQuality
      ? siteQuality.status !== "BLOCKED" && siteQuality.errors.length === 0
      : false,
    // Page by page: one page that could not be audited or measured is that page's gap. A gate that did
    // not run while every page has an answer contradicts them, and then none of them counts.
    axe:
      (evidence?.axe.length ?? 0) > 0 &&
      !(
        evidence?.gates.axe === "NOT_RUN" &&
        evidence.axe.every(({ status }) => status !== "NOT_RUN")
      ),
    discoverability: evidence ? ranStatus(evidence.gates.discoverability) : false,
    "rendered-site": evidence ? ranStatus(evidence.gates.rendered_site) : false,
    motion: motion
      ? ["PASS", "FAIL", "NO_SCENES"].includes(motion.status) && motion.errors.length === 0
      : false,
    acceptance: (acceptance?.rows.length ?? 0) > 0,
  };
  return {
    schema: CAMPAIGN_OBSERVATION_SCHEMA,
    candidate_id: input.candidate_id,
    expected: { routes: [...expected.routes], viewports: [...expected.viewports] },
    ran,
    findings,
    gaps: withUndecidedRows(gapsOf(answers, ran, expected), evidence),
    undecided_contrast: (evidence?.axe_detail ?? []).flatMap((page) =>
      page.undecided.filter((node) => node.rule === CONTRAST_RULE),
    ),
    errors,
  };
}

/** One entry per fault, so a page that fixes one of three counts as better, not as unchanged. */
const faultsOf = (check: { detail: string; faults?: string[] }): string[] =>
  check.faults?.length ? check.faults : [check.detail];

function observeAxe(
  evidence: EvidenceLike,
  answers: Answers,
  findings: ObservedFinding[],
  errors: string[],
): void {
  for (const page of evidence.axe) {
    if (page.status === "NOT_RUN")
      errors.push(`axe: ${page.route}@${page.viewport}: ${page.error ?? "not audited"}`);
    for (const violation of page.violations)
      for (const node of violation.nodes)
        findings.push({
          source: "axe",
          check: `axe:${violation.id}`,
          severity: "fail",
          route: page.route,
          viewport: page.viewport,
          selector: node.target,
          detail: `${violation.id} at ${node.target}`,
          dimension: axeDimension(violation.id),
          layer: "TEMPLATE",
        });
  }
  for (const page of evidence.axe_detail ?? []) {
    if (Object.keys(page.rules).length === 0) continue;
    const undecided = (rules: (rule: string) => boolean): string =>
      page.undecided
        .filter((node) => rules(node.rule))
        .map((node) => `${node.rule} at ${node.target}: ${node.reason}`)
        .slice(0, 3)
        .join("; ");
    const answer = (check: string, detail: string) =>
      answers.add(
        "axe",
        check,
        page.route,
        page.viewport,
        detail ? "undecided" : "decided",
        detail,
      );
    answer(
      WHOLE,
      undecided((rule) => !(rule in AXE_RULE_DIMENSION)),
    );
    for (const rule of Object.keys(AXE_RULE_DIMENSION))
      if (page.rules[rule])
        answer(
          rule,
          undecided((candidate) => candidate === rule),
        );
  }
}

/** The dimension a rendered-site check measures; an unknown check stops the campaign. */
function renderedDimension(name: string, viewport: string): QualityDimension {
  const dimension =
    name === "cta_not_obstructed" ? ctaDimension(viewport) : RENDERED_SITE_DIMENSION[name];
  if (!dimension)
    throw new Error(
      `rendered-site check ${name} has no quality dimension; add it to RENDERED_SITE_DIMENSION`,
    );
  return dimension;
}

function observeRenderedSite(
  evidence: EvidenceLike,
  answers: Answers,
  findings: ObservedFinding[],
): void {
  const report = evidence.rendered_site;
  if (!report) return;
  const row = (check: RenderCheck, route: string, viewport: string): void => {
    const dimension = renderedDimension(check.name, viewport);
    answers.add(
      "rendered-site",
      check.name,
      route,
      viewport,
      check.status === "UNKNOWN" ? "undecided" : "decided",
      check.detail,
    );
    if (check.status === "FAIL")
      for (const detail of faultsOf(check))
        findings.push({
          source: "rendered-site",
          check: check.name,
          severity: "fail",
          route,
          viewport,
          selector: "",
          detail,
          dimension,
          layer: "TEMPLATE",
        });
  };
  for (const check of report.site_checks) row(check, WHOLE, "all");
  for (const page of report.routes) {
    for (const check of page.checks) row(check, page.route, page.viewport);
    // The evidence harness fails a page that asks for anything beyond its own origin.
    for (const url of new Set(page.external_requests ?? []))
      findings.push({
        source: "rendered-site",
        check: "external_requests",
        severity: "fail",
        route: page.route,
        viewport: page.viewport,
        selector: "",
        detail: `requests ${url}`,
        dimension: "runtime.asset_failures",
        layer: "TEMPLATE",
      });
  }
}

function observeDiscoverability(
  evidence: EvidenceLike,
  answers: Answers,
  findings: ObservedFinding[],
  everywhere: (source: EvaluatorSource, routes: readonly string[]) => void,
  routes: readonly string[],
): void {
  everywhere("discoverability", routes);
  const checks = evidence.discoverability ?? [];
  for (const check of checks) {
    if (check.status === "PASS" || check.status === "FAIL")
      answers.add("discoverability", check.check_id, WHOLE, WHOLE, "decided", check.detail);
    if (check.status === "FAIL")
      findings.push({
        source: "discoverability",
        check: check.check_id,
        severity: "fail",
        route: check.subject,
        viewport: "all",
        selector: "",
        detail: check.detail,
        dimension: DISCOVERABILITY_DIMENSION[check.check_id] ?? "seo.metadata",
        layer: "TEMPLATE",
      });
  }
  if (evidence.gates.discoverability === "FAIL" && !checks.some((check) => check.status === "FAIL"))
    findings.push(gateFinding("discoverability", "seo.metadata"));
}

const gateFinding = (source: EvaluatorSource, dimension: QualityDimension): ObservedFinding => ({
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

/** Every check the dimension needs ran, and decided, on every page and viewport. */
export function isMeasured(
  observation: CandidateObservation,
  dimension: QualityDimension,
): boolean {
  return REQUIRED_CHECKS[dimension] !== undefined && !observation.gaps[dimension];
}

/** Why a dimension has no complete measurement: a missing check outweighs an undecided one. */
export function inconclusiveReason(
  observation: CandidateObservation,
  dimension: QualityDimension,
): InconclusiveReason {
  if (isHumanDecidedDimension(dimension)) return "person";
  const gaps = observation.gaps[dimension] ?? [];
  return gaps.length > 0 && gaps.every((gap) => gap.reason === "undecided")
    ? "undecided"
    : "not_run";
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
  for (const observation of [current, baseline, champion])
    if (observation && observation.schema !== CAMPAIGN_OBSERVATION_SCHEMA)
      throw new Error(
        `candidate ${observation.candidate_id} was measured as ${observation.schema}; ${CAMPAIGN_OBSERVATION_SCHEMA} is never compared with it`,
      );
  const useBaseline = baseline && baseline.candidate_id !== current.candidate_id ? baseline : null;
  const useChampion = champion && champion.candidate_id !== current.candidate_id ? champion : null;
  return QUALITY_DIMENSIONS.map((dimension) => {
    const hard = isHardGateDimension(dimension);
    const found = findingsFor(current, dimension);
    const measured = isMeasured(current, dimension);
    // A finding is a failure whatever else is missing; without one, a gap leaves it open.
    if (found.length === 0 && !measured)
      return buildQualityDimensionResult({
        dimension,
        candidate_id: current.candidate_id,
        campaign_id: args.campaign_id,
        hard_gate: hard,
        status: "INCONCLUSIVE",
        inconclusive_reason: inconclusiveReason(current, dimension),
        confidence: "LOW",
        responsible_layer: "PRESENTATION",
        measurements: { gaps: current.gaps[dimension]?.length ?? 0 },
        evidence_refs: args.evidence_refs,
      });
    const verdictAgainst = (reference: CandidateObservation | null): QualityVerdict | null =>
      reference && measured && isMeasured(reference, dimension)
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
      confidence: measured ? "HIGH" : "MEDIUM",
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
