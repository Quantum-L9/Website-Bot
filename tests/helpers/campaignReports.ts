// L9_META: layer=test, role=campaign_report_doubles, status=active, version=1.0.0
//
// Evaluator reports of a site on which every campaign check ran, on every page and viewport, and
// passed. A test changes the one thing it is about.
import type { EvaluatedReports } from "../../src/campaigns/compiler-deps.js";
import { CAMPAIGN_RULES_VERSION } from "../../src/campaigns/quality-dimensions.js";
import type { ReviewPackage } from "../../src/campaigns/review-package.js";
import { REQUIRED_CHECKS } from "../../src/campaigns/site-quality-dimensions.js";
import { PAGE_ACCEPTANCE_CHECKS } from "../../src/validation/page-acceptance.js";
import {
  buildLayoutReport,
  DEFAULT_LAYOUT_OPTIONS,
  type LayoutModel,
} from "../../src/validation/rendered-layout/checks.js";
import { DEFAULT_RENDER_VIEWPORTS } from "../../src/validation/rendered-site.js";

export type CompleteReports = {
  [K in keyof Required<EvaluatedReports>]: NonNullable<EvaluatedReports[K]>;
};

/** A page with nothing to find. */
export const cleanLayout = (
  route: string,
  viewport: LayoutModel["viewport"] = { name: "mobile", width: 390, height: 844 },
): LayoutModel => ({
  route,
  viewport,
  textBoxes: [],
  decorations: [],
  labels: [],
  marks: [],
  bands: [],
  fonts: [],
  fontFaces: [],
});

/** The layout report of every page, with `models` standing in for the pages they name. */
export function layoutReport(routes: readonly string[], models: readonly LayoutModel[] = []) {
  const pages = DEFAULT_RENDER_VIEWPORTS.flatMap((viewport) =>
    routes.map(
      (route) =>
        models.find((model) => model.route === route && model.viewport.name === viewport.name) ??
        cleanLayout(route, { ...viewport }),
    ),
  );
  return buildLayoutReport(pages, { ...DEFAULT_LAYOUT_OPTIONS, businessName: "Example" });
}

const renderedChecks = [
  ...new Set(
    Object.values(REQUIRED_CHECKS).flatMap((checks) =>
      checks.flatMap(({ source, check }) => (source === "rendered-site" && check ? [check] : [])),
    ),
  ),
];

export function completeReports(routes: readonly string[]): CompleteReports {
  const places = DEFAULT_RENDER_VIEWPORTS.flatMap(({ name: viewport }) =>
    routes.map((route) => ({ route, viewport })),
  );
  return {
    layout: layoutReport(routes),
    siteQuality: {
      schema: "website-bot.site-quality-report/v1",
      status: "PASS",
      target: "dist",
      business_name: "Example",
      pages: routes.map((path) => ({ path, status: 200, words: 500, floor: 100, findings: 0 })),
      summary: { pages: routes.length, fail: 0, warn: 0, by_check: {} },
      findings: [],
      errors: [],
    } as CompleteReports["siteQuality"],
    evidence: {
      gates: { discoverability: "PASS", rendered_site: "PASS", axe: "PASS" },
      axe: places.map((place) => ({ ...place, status: "PASS" as const, violations: [] })),
      axe_detail: places.map((place) => ({
        ...place,
        rules: { "color-contrast": "pass", "target-size": "pass", "image-alt": "pass" },
        undecided: [],
      })),
      rendered_site: {
        site_checks: [{ name: "robots_txt", status: "PASS", detail: "present" }],
        routes: places.map((place) => ({
          ...place,
          checks: renderedChecks.map((name) => ({ name, status: "PASS" as const, detail: "ok" })),
        })),
      },
      discoverability: [
        {
          check_id: "sitemap.exact_indexable_set",
          subject: "sitemap",
          status: "PASS",
          detail: "exact",
        },
      ],
    },
    motion: {
      status: "NO_SCENES",
      findings: [],
      routes: places.map(({ route, viewport }) => ({ route, viewport: { name: viewport } })),
      errors: [],
    },
    acceptance: {
      rows: places.flatMap((place) =>
        PAGE_ACCEPTANCE_CHECKS.map((check) => ({
          check,
          ...place,
          status: "PASS" as const,
          detail: "ok",
        })),
      ),
      errors: [],
    },
  };
}

/** A review package with nothing in it, for a runner test that is not about its content. */
export function emptyReviewPackage(candidateId: string): ReviewPackage {
  return {
    schema: "website-bot.campaign-review-package/v1",
    rules_version: CAMPAIGN_RULES_VERSION,
    campaign_id: "test",
    candidate_id: candidateId,
    screenshots: ["home-mobile.png"],
    failures: [],
    questions: [],
    unmeasured: [],
    against_start: null,
    open_findings: [],
    undecided_contrast: [],
  };
}
