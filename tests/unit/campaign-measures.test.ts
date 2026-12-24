// L9_META: layer=test, role=campaign_measures, status=active, version=1.0.0
//
// Every quality dimension a campaign requires has a source, and each check is filed under what it
// measures. A dimension passes only when every check it needs ran, and decided, on every page and
// viewport: a check that is missing for one page and a check that could not decide are never a pass.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { EvaluatedReports } from "../../src/campaigns/compiler-deps.js";
import {
  CAMPAIGN_RULES_VERSION,
  HARD_GATE_DIMENSIONS,
  type QualityDimension,
} from "../../src/campaigns/quality-dimensions.js";
import {
  type CandidateObservation,
  dimensionResultsFor,
  observeCandidate,
  RENDERED_SITE_DIMENSION,
  REQUIRED_CHECKS,
  type RequiredCheck,
} from "../../src/campaigns/site-quality-dimensions.js";
import type { LayoutCheckId } from "../../src/validation/rendered-layout/checks.js";
import { type CompleteReports, completeReports } from "../helpers/campaignReports.js";

const ROUTES = ["/", "/contact"];
const observe = (reports: EvaluatedReports, id = "C0") =>
  observeCandidate({ candidate_id: id, expected: { routes: ROUTES }, ...reports });
const resultOf = (observation: CandidateObservation, dimension: QualityDimension) => {
  const result = dimensionResultsFor({
    campaign_id: "t",
    current: observation,
    baseline: observation,
    champion: null,
  }).find((entry) => entry.dimension === dimension);
  assert.ok(result);
  return result;
};

/** The page and viewport a required check is changed on. */
const place = (check: RequiredCheck) => ({
  route: "/contact",
  viewport: check.viewport ?? "mobile",
});
type Change = "missing" | "UNKNOWN" | "FAIL";

/** The complete reports with one required check changed on one page. */
function changed(check: RequiredCheck, change: Change): EvaluatedReports {
  const reports: CompleteReports = completeReports(ROUTES);
  const at = place(check);
  const here = (row: { route: string; viewport: string }) =>
    row.route === at.route && row.viewport === at.viewport;
  const { evidence, acceptance } = reports;
  if (check.source === "rendered-site") {
    const page = evidence.rendered_site?.routes.find(here);
    assert.ok(page);
    page.checks = page.checks.flatMap((row) =>
      row.name !== check.check
        ? [row]
        : change === "missing"
          ? []
          : [{ ...row, status: change, detail: "changed" }],
    );
  } else if (check.source === "acceptance") {
    acceptance.rows = acceptance.rows.flatMap((row) =>
      row.check !== check.check || !here(row)
        ? [row]
        : change === "missing"
          ? []
          : [
              {
                ...row,
                status: change === "UNKNOWN" ? ("UNDECIDED" as const) : change,
                detail: "changed",
              },
            ],
    );
  } else if (check.source === "axe") {
    const rule = check.check ?? "image-alt";
    const page = evidence.axe_detail?.find(here);
    const result = evidence.axe.find(here);
    assert.ok(page && result);
    if (change === "missing") {
      if (check.check) delete page.rules[check.check];
      else page.rules = {};
    } else if (change === "FAIL") {
      page.rules[rule] = "violation";
      result.violations.push({ id: rule, nodes: [{ target: "a" }] });
    } else {
      page.rules[rule] = "undecided";
      page.undecided.push({
        rule,
        ...at,
        target: "a",
        html: "<a>",
        reason: "a background gradient",
        foreground: "rgb(0, 0, 0)",
        background: null,
      });
    }
  } else if (check.source === "layout" && check.check) {
    // A layout check measures or the whole probe stops, so it is never undecided.
    const name = check.check as LayoutCheckId;
    if (change === "missing")
      delete (reports.layout.counts as Partial<Record<string, number>>)[name];
    else {
      reports.layout.status = "FAIL";
      reports.layout.findings.push({
        check: name,
        severity: "fail",
        ...at,
        selector: "img",
        detail: "changed",
        measurements: {},
      });
    }
  } else if (check.source === "discoverability" && check.check) {
    if (change === "missing") evidence.discoverability = [];
    else {
      evidence.gates.discoverability = "FAIL";
      evidence.discoverability = [
        { check_id: check.check, subject: "sitemap", status: change, detail: "changed" },
      ];
    }
  }
  return reports;
}

test("on a site where every check ran and passed, every dimension but the person's passes", () => {
  const observation = observe(completeReports(ROUTES));
  assert.deepEqual(observation.gaps, {});
  const open = dimensionResultsFor({
    campaign_id: "t",
    current: observation,
    baseline: observation,
    champion: null,
  }).filter((result) => result.status !== "PASS");
  assert.deepEqual(
    open.map((result) => [result.dimension, result.status, result.inconclusive_reason]),
    [["conversion.trust_visibility", "INCONCLUSIVE", "person"]],
  );
});

test("every required dimension has a source, and trust is not one of the automatic gates", () => {
  const unsourced = HARD_GATE_DIMENSIONS.filter((dimension) => !REQUIRED_CHECKS[dimension]);
  assert.deepEqual(unsourced, []);
  assert.ok(!HARD_GATE_DIMENSIONS.includes("conversion.trust_visibility"));
});

for (const [dimension, checks] of Object.entries(REQUIRED_CHECKS) as Array<
  [QualityDimension, readonly RequiredCheck[]]
>)
  for (const check of checks) {
    if (!check.check) continue;
    test(`${dimension} needs ${check.source} ${check.check}: it fails, is undecided and is missing on one page`, () => {
      const failed = resultOf(observe(changed(check, "FAIL")), dimension);
      assert.equal(failed.status, "FAIL");
      const missing = resultOf(observe(changed(check, "missing")), dimension);
      assert.deepEqual(
        [missing.status, missing.inconclusive_reason, missing.verdict_vs_baseline],
        ["INCONCLUSIVE", "not_run", null],
      );
      if (check.source === "discoverability" || check.source === "layout") return;
      const undecided = resultOf(observe(changed(check, "UNKNOWN")), dimension);
      assert.deepEqual(
        [undecided.status, undecided.inconclusive_reason],
        ["INCONCLUSIVE", "undecided"],
      );
    });
  }

test("a failure is filed under its own dimension and no other", () => {
  for (const [name, dimension] of Object.entries(RENDERED_SITE_DIMENSION)) {
    const reports = completeReports(ROUTES);
    reports.evidence.gates.rendered_site = "FAIL";
    reports.evidence.rendered_site?.routes[0]?.checks.push({ name, status: "FAIL", detail: "x" });
    const observation = observe(reports);
    assert.deepEqual(
      observation.findings.map((finding) => [finding.check, finding.dimension]),
      [[name, dimension]],
    );
    if (dimension !== "responsive.overflow")
      assert.equal(resultOf(observation, "responsive.overflow").status, "PASS", name);
  }
});

test("a call to action is judged for the screen it is on", () => {
  const check: RequiredCheck = {
    source: "acceptance",
    check: "primary_action",
    viewport: "mobile",
  };
  const observation = observe(changed(check, "FAIL"));
  assert.equal(resultOf(observation, "conversion.mobile_cta").status, "FAIL");
  assert.equal(resultOf(observation, "conversion.primary_cta").status, "PASS");
});

test("every check the rendered-site validator can report has a dimension; an unknown one stops the campaign", () => {
  const source = readFileSync("src/validation/rendered-site.ts", "utf8");
  const names = new Set(
    [...source.matchAll(/(?:push\(\s*|name: )"([a-z0-9]+(?:_[a-z0-9]+)+)"/g)].map(
      (match) => match[1] as string,
    ),
  );
  assert.ok(names.size >= 25, `${names.size} check names found`);
  const unmapped = [...names].filter(
    (name) => name !== "cta_not_obstructed" && !RENDERED_SITE_DIMENSION[name],
  );
  assert.deepEqual(unmapped, []);
  const reports = completeReports(ROUTES);
  reports.evidence.rendered_site?.routes[0]?.checks.push({
    name: "a_new_check",
    status: "PASS",
    detail: "",
  });
  assert.throws(() => observe(reports), /a_new_check has no quality dimension/);
});

test("an evaluator that did not run, or skipped a page, leaves its dimensions open", () => {
  const without = (reports: Partial<EvaluatedReports>) =>
    observe({ ...completeReports(ROUTES), ...reports });
  assert.equal(resultOf(without({ layout: null }), "visual.spacing").status, "INCONCLUSIVE");
  assert.equal(
    resultOf(without({ siteQuality: null }), "business.fact_accuracy").status,
    "INCONCLUSIVE",
  );
  assert.equal(resultOf(without({ motion: null }), "visual.coherence").status, "INCONCLUSIVE");
  const onePage = completeReports(["/"]);
  for (const dimension of HARD_GATE_DIMENSIONS.filter(
    (name) => name !== "seo.metadata" && name !== "architecture.route_coverage",
  ))
    assert.equal(
      resultOf(observe(onePage), dimension).status,
      "INCONCLUSIVE",
      `${dimension} with one of two pages measured`,
    );
  assert.equal(resultOf(observe(onePage), "architecture.route_coverage").status, "INCONCLUSIVE");
});

test("each fault is a finding, so a version that fixes one of three is better, not unchanged", () => {
  const withFaults = (id: string, faults: string[]) => {
    const reports = completeReports(ROUTES);
    const page = reports.evidence.rendered_site?.routes[0];
    const row = page?.checks.find((check) => check.name === "internal_links_resolve");
    assert.ok(row);
    Object.assign(row, { status: "FAIL", detail: "unresolved: many", faults });
    const heading = reports.acceptance.rows.find((entry) => entry.check === "heading_hierarchy");
    assert.ok(heading);
    Object.assign(heading, { status: "FAIL", faults });
    reports.evidence.axe[0]?.violations.push({
      id: "target-size",
      nodes: faults.map((target) => ({ target })),
    });
    return observe(reports, id);
  };
  const start = withFaults("C0", ["/a", "/b", "/c"]);
  const results = dimensionResultsFor({
    campaign_id: "t",
    current: withFaults("C1", ["/a", "/b"]),
    baseline: start,
    champion: null,
  });
  for (const dimension of [
    "runtime.broken_links",
    "visual.hierarchy",
    "responsive.touch_targets",
  ]) {
    const result = results.find((entry) => entry.dimension === dimension);
    assert.equal(result?.measurements.findings, 2, dimension);
    assert.equal(result?.verdict_vs_baseline, "IMPROVED", dimension);
  }
});

test("an evaluator that did not finish measured nothing, whatever it managed to say", () => {
  const complete = () => completeReports(ROUTES);
  const status = (reports: EvaluatedReports, dimension: QualityDimension) =>
    resultOf(observe(reports), dimension).status;
  const layout = complete();
  layout.layout.status = "NOT_RUN";
  assert.equal(status(layout, "visual.spacing"), "INCONCLUSIVE", "layout");
  const quality = complete();
  quality.siteQuality.errors = ["/contact did not render"];
  assert.equal(status(quality, "business.fact_accuracy"), "INCONCLUSIVE", "site-quality errors");
  const motion = complete();
  motion.motion.errors = ["the browser closed"];
  assert.equal(status(motion, "conversion.primary_cta"), "INCONCLUSIVE", "motion errors");
  const gate = complete();
  gate.evidence.gates.discoverability = "NOT_RUN";
  assert.equal(status(gate, "seo.metadata"), "INCONCLUSIVE", "discoverability gate");
  const crashed = complete();
  const page = crashed.evidence.axe[0];
  const detail = crashed.evidence.axe_detail?.[0];
  assert.ok(page && detail);
  Object.assign(page, { status: "NOT_RUN", error: "the audit did not finish within 60 s" });
  detail.rules = {};
  const observation = observe(crashed);
  for (const dimension of [
    "accessibility.structure",
    "accessibility.contrast",
    "responsive.touch_targets",
  ] as const)
    assert.equal(resultOf(observation, dimension).inconclusive_reason, "not_run", dimension);
  assert.deepEqual(observation.errors, ["axe: /@desktop: the audit did not finish within 60 s"]);
});

test("a gate that fails without a row, and a page that asks another origin, are failures", () => {
  const reports = completeReports(ROUTES);
  reports.evidence.gates = { discoverability: "FAIL", rendered_site: "FAIL", axe: "PASS" };
  reports.evidence.rendered_site = null;
  reports.evidence.discoverability = [];
  const observation = observe(reports);
  assert.equal(resultOf(observation, "seo.metadata").status, "FAIL");
  assert.equal(resultOf(observation, "architecture.route_coverage").status, "FAIL");
  const outside = completeReports(ROUTES);
  const page = outside.evidence.rendered_site?.routes[1];
  assert.ok(page);
  page.external_requests = ["https://a.test/x.js", "https://b.test/y.js", "https://a.test/x.js"];
  assert.equal(resultOf(observe(outside), "runtime.asset_failures").measurements.findings, 2);
});

test("a failure outweighs a gap, and an incomplete measurement is never compared", () => {
  const reports = changed({ source: "axe", check: "color-contrast" }, "UNKNOWN");
  reports.evidence?.axe[0]?.violations.push({ id: "color-contrast", nodes: [{ target: "p" }] });
  const base = observe(completeReports(ROUTES));
  const current = observe(reports, "C1");
  const contrast = dimensionResultsFor({
    campaign_id: "t",
    current,
    baseline: base,
    champion: null,
  }).find((result) => result.dimension === "accessibility.contrast");
  assert.equal(contrast?.status, "FAIL");
  assert.equal(contrast?.verdict_vs_baseline, null);
  assert.equal(current.undecided_contrast[0]?.target, "a");
});

test("an observation of the first rules is never compared with a current one", () => {
  const current = observe(completeReports(ROUTES), "C1");
  const old = {
    ...observe(completeReports(ROUTES)),
    schema: "website-bot.campaign-observation/v1",
  } as unknown as CandidateObservation;
  assert.throws(
    () => dimensionResultsFor({ campaign_id: "t", current, baseline: old, champion: null }),
    /never compared/,
  );
  assert.equal(CAMPAIGN_RULES_VERSION, "website-bot.campaign-rules/v3");
});

test("text that is cut off, covered or not inspected keeps its dimension from passing", () => {
  const add = (name: string, status: "FAIL" | "UNKNOWN") => {
    const reports = completeReports(ROUTES);
    if (status === "FAIL") reports.evidence.gates.rendered_site = "FAIL";
    const page = reports.evidence.rendered_site?.routes[0];
    assert.ok(page);
    page.checks = page.checks.filter((row) => row.name !== name);
    page.checks.push({ name, status, detail: "x" });
    return resultOf(observe(reports), "visual.legibility").status;
  };
  // visual_facts_collected is written only when something went wrong, so no page is asked for it.
  for (const name of ["headings_not_clipped", "visual_facts_collected"]) {
    assert.equal(add(name, "FAIL"), "FAIL", name);
    assert.equal(add(name, "UNKNOWN"), "INCONCLUSIVE", name);
  }
  const covered = completeReports(ROUTES);
  covered.layout.status = "FAIL";
  covered.layout.findings.push({
    check: "overlay-over-text",
    severity: "fail",
    route: "/",
    viewport: "mobile",
    selector: "nav",
    detail: "covers",
    measurements: {},
  });
  assert.equal(resultOf(observe(covered), "visual.legibility").status, "FAIL");
  const faded = completeReports(ROUTES);
  faded.motion.status = "FAIL";
  faded.motion.findings.push({
    check: "motion-hidden-content",
    route: "/",
    viewport: "mobile",
    message: "hidden",
  });
  assert.equal(resultOf(observe(faded), "visual.legibility").status, "FAIL");
});

test("a gate that contradicts its own rows is never read as a pass", () => {
  const failing = (change: (reports: CompleteReports) => void) => {
    const reports = completeReports(ROUTES);
    change(reports);
    return observe(reports);
  };
  const cases: [string, QualityDimension, (reports: CompleteReports) => void][] = [
    [
      "rendered-site",
      "architecture.route_coverage",
      (reports) => {
        reports.evidence.gates.rendered_site = "FAIL";
      },
    ],
    [
      "axe",
      "accessibility.structure",
      (reports) => {
        reports.evidence.gates.axe = "FAIL";
      },
    ],
    [
      "layout",
      "visual.legibility",
      (reports) => {
        reports.layout.status = "FAIL";
      },
    ],
    [
      "site-quality",
      "business.fact_accuracy",
      (reports) => {
        reports.siteQuality.status = "FAIL";
      },
    ],
    [
      "motion",
      "visual.legibility",
      (reports) => {
        reports.motion.status = "FAIL";
      },
    ],
  ];
  for (const [source, dimension, change] of cases) {
    const observation = failing(change);
    assert.deepEqual(
      observation.findings.map((finding) => [finding.source, finding.check]),
      [[source, `${source}-gate`]],
    );
    assert.equal(resultOf(observation, dimension).status, "FAIL", source);
  }
  // The axe gate says it did not run, yet every page has a result: no result is believed.
  const unrun = failing((reports) => {
    reports.evidence.gates.axe = "NOT_RUN";
  });
  for (const dimension of [
    "accessibility.contrast",
    "accessibility.structure",
    "responsive.touch_targets",
  ] as const)
    assert.equal(resultOf(unrun, dimension).status, "INCONCLUSIVE", dimension);
  // One page that was not audited explains the gate, and stays that page's gap.
  const partly = failing((reports) => {
    reports.evidence.gates.axe = "NOT_RUN";
    const page = reports.evidence.axe[0];
    const detail = reports.evidence.axe_detail?.[0];
    assert.ok(page && detail);
    page.status = "NOT_RUN";
    detail.rules = {};
  });
  assert.equal(partly.gaps["responsive.touch_targets"]?.length, 1);
});

test("missing and shared titles and descriptions are filed under the metadata, which needs that check", () => {
  for (const check of [
    "empty-title",
    "empty-description",
    "duplicate-title",
    "duplicate-description",
  ] as const) {
    const reports = completeReports(ROUTES);
    reports.siteQuality.status = "FAIL";
    reports.siteQuality.findings.push({
      check,
      severity: "fail",
      direction: "content",
      detail: "x",
      location: { route: "/" },
    } as (typeof reports.siteQuality.findings)[number]);
    const observation = observe(reports);
    assert.equal(resultOf(observation, "seo.metadata").status, "FAIL", check);
    assert.equal(resultOf(observation, "content.requirement_coverage").status, "PASS", check);
  }
  const unread = observe({ ...completeReports(ROUTES), siteQuality: null });
  assert.equal(resultOf(unread, "seo.metadata").status, "INCONCLUSIVE");
});
