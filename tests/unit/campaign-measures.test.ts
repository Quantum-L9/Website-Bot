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
      if (check.source === "discoverability") return;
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
  assert.equal(CAMPAIGN_RULES_VERSION, "website-bot.campaign-rules/v2");
});
