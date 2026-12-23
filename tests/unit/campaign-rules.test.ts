// L9_META: layer=test, role=campaign_rules, status=active, version=1.0.0
//
// Campaign rules v3 (design contract section 9 and 10): a campaign improves until no useful change or
// budget is left, then the best version meets the review gate. Every version,
// changed or not, needs a pass on every required measure. A person decides trust and the contrast nodes axe could not; neither is a pass.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  atomicWriteManifest,
  buildCampaignManifest,
} from "../../src/campaigns/campaign-manifest.js";
import { evaluateChampionPromotion } from "../../src/campaigns/candidate-evaluation.js";
import { buildCandidateMutationPlan } from "../../src/campaigns/mutation-plan.js";
import { buildQualityDeltaIndex } from "../../src/campaigns/quality-delta-index.js";
import { buildQualityDimensionResult } from "../../src/campaigns/quality-dimension-result.js";
import { HARD_GATE_DIMENSIONS } from "../../src/campaigns/quality-dimensions.js";
import { buildReviewPackage, renderReviewPackage } from "../../src/campaigns/review-package.js";
import { isReviewable, reviewBlockers } from "../../src/campaigns/reviewable.js";
import { runCampaign } from "../../src/campaigns/runner.js";
import {
  dimensionResultsFor,
  observeCandidate,
} from "../../src/campaigns/site-quality-dimensions.js";
import {
  type CampaignBudget,
  type CampaignDeps,
  type InconclusiveReason,
  NothingLeftToChangeError,
  type QualityDeltaIndex,
  type QualityVerdict,
} from "../../src/campaigns/types.js";
import { screenshotName } from "../../src/validation/rendered-site.js";
import { completeReports, emptyReviewPackage } from "../helpers/campaignReports.js";

type Entry =
  | { status: "PASS" | "FAIL"; verdict?: QualityVerdict | null }
  | { status: "INCONCLUSIVE"; reason?: InconclusiveReason };

/** Every required dimension passes and matches the start, except the ones given. */
function index(id: string, entries: Record<string, Entry> = {}): QualityDeltaIndex {
  const given: Record<string, Entry> = {
    ...Object.fromEntries(
      [
        ...HARD_GATE_DIMENSIONS,
        "visual.hierarchy",
        "visual.legibility",
        "visual.brand_distinction",
      ].map((name) => [name, { status: "PASS" }]),
    ),
    ...entries,
  };
  const start = id === "C0";
  return buildQualityDeltaIndex({
    campaign_id: "rules",
    candidate_id: id,
    results: Object.entries(given).map(([dimension, entry]) =>
      buildQualityDimensionResult({
        dimension,
        candidate_id: id,
        campaign_id: "rules",
        hard_gate: (HARD_GATE_DIMENSIONS as readonly string[]).includes(dimension),
        status: entry.status,
        ...(entry.status === "INCONCLUSIVE"
          ? { inconclusive_reason: entry.reason }
          : {
              verdict_vs_baseline:
                entry.verdict !== undefined ? entry.verdict : start ? null : "NON_REGRESSED",
            }),
      }),
    ),
  });
}

const FLAGS = {
  build_passed: true,
  business_truth_passed: true,
  artifact_lineage_passed: true,
  blueprint_conformance_passed: true,
  seo_content_contract_passed: true,
  campaign_confidence_sufficient: true,
};
const plan = (id: string) =>
  buildCandidateMutationPlan({
    candidate_id: id,
    parent_candidate_id: "C0",
    layer: "PRESENTATION",
    target_paths: ["presentation.visual_system.space.gutter"],
    forbidden_paths: ["content"],
    unchanged_contract: ["semantic_spec"],
    primary_dimension: "visual.spacing",
    guardrail_dimensions: ["conversion.primary_cta"],
    expected_causal_path: ["presentation-spec"],
    expected_effects: { "visual.spacing": "IMPROVED" },
    confidence_before: 0.5,
    inherited_artifacts: {},
    experimental_control: { inherited_exact: [], changed: ["visual_system.space.gutter"] },
    mutation_signature: {
      layer: "PRESENTATION",
      archetype: "/",
      component: "gap",
      operation_class: "gutter-step-down",
      dimensions: { target: ["visual.spacing"], guardrails: ["conversion.primary_cta"] },
      context: { vertical: "x", conversion_model: "lead_generation", mobile_priority: "high" },
    },
  });

/** Runs a campaign over fixed results: C1, C2, ... are proposed in order, then nothing is left. */
async function campaign(
  indexes: QualityDeltaIndex[],
  budget: Partial<CampaignBudget> = {},
  reworkManifest: (manifest: Record<string, unknown>) => void = () => {},
  review: CampaignDeps["reviewPackage"] | null = async (id) => emptyReviewPackage(id),
) {
  const root = mkdtempSync(join(tmpdir(), "campaign-rules-"));
  try {
    const manifest = buildCampaignManifest({
      campaign_id: "rules",
      source_url: "compiler:x",
      site_slug: "x",
      context_signature: {} as never,
      budget,
    });
    reworkManifest(manifest as unknown as Record<string, unknown>);
    atomicWriteManifest(root, manifest);
    const before = readFileSync(join(root, "campaign-manifest.json"), "utf8");
    const events: string[] = [];
    let proposed = 0;
    const outcome = await runCampaign({
      campaignRoot: root,
      until: "reviewable",
      deps: {
        watch: (event) => events.push(event),
        async evaluateCandidate(id) {
          const found = indexes.find((entry) => entry.candidate_id === id);
          assert.ok(found, id);
          return found;
        },
        async retrieveLearnings() {
          return [];
        },
        async proposeMutation() {
          proposed += 1;
          if (!indexes.some((entry) => entry.candidate_id === `C${proposed}`))
            throw new NothingLeftToChangeError("the catalog is used up");
          return plan(`C${proposed}`);
        },
        async buildIncrementally() {
          return { buildRef: null };
        },
        async runCheapestAdequateTests() {
          return { viable: true };
        },
        ...(review ? { reviewPackage: review } : {}),
      },
    }).catch((error: Error) => {
      assert.equal(readFileSync(join(root, "campaign-manifest.json"), "utf8"), before);
      throw error;
    });
    const written = existsSync(join(root, "review-package.json"));
    return { outcome, events, written };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const GAPS: Record<string, Entry> = { "visual.spacing": { status: "FAIL" } };
const FEWER_GAPS: Record<string, Entry> = {
  "visual.spacing": { status: "FAIL", verdict: "IMPROVED" },
};

test("the runner does not stop at the first version that passes: it improves, then reviews the best", async () => {
  // C0 already clears every gate; an open, non-blocking finding can still be improved.
  const { outcome, events } = await campaign([index("C0", GAPS), index("C1", FEWER_GAPS)]);
  assert.equal(outcome.terminal, "REVIEWABLE");
  assert.equal(outcome.campaign.champion?.candidate_id, "C1");
  assert.ok(events.indexOf("PROMOTE C1") < events.indexOf("REVIEWABILITY PASS"));
  assert.ok(
    events.some((event) => /^REVIEW CHECK C1 \(nothing useful is left to change/.test(event)),
    "nothing left to change leads to the review check",
  );
  assert.equal(outcome.campaign.last_error, null);
});

test("a used-up budget, and rounds without progress, lead to the review check too", async () => {
  const spent = await campaign([index("C0", GAPS), index("C1", FEWER_GAPS)], {
    max_candidate_builds: 1,
  });
  assert.equal(spent.outcome.terminal, "REVIEWABLE");
  assert.ok(spent.events.includes("REVIEW CHECK C1 (the budget is used up)"));
  const same: Record<string, Entry> = { "visual.spacing": { status: "FAIL" } };
  const stuck = await campaign([index("C0", GAPS), index("C1", same), index("C2", same)], {
    stop_after_no_improvement_rounds: 2,
  });
  assert.equal(stuck.outcome.terminal, "REVIEWABLE");
  assert.equal(stuck.outcome.campaign.champion, null, "the clean starting version is the best");
});

test("a best version that does not pass is never REVIEWABLE, and every blocker is named", async () => {
  const failing: Record<string, Entry> = { "seo.internal_links": { status: "FAIL" } };
  const { outcome } = await campaign([index("C0", failing)]);
  assert.equal(outcome.terminal, "EXHAUSTED");
  assert.equal(outcome.escalation?.best_candidate, "C0");
  assert.equal(outcome.escalation?.persistent_blocking_dimension, "seo.internal_links");
  assert.match(
    outcome.campaign.last_error ?? "",
    /nothing useful is left to change: the catalog is used up; C0 cannot be reviewed: .*seo\.internal_links \(failed/,
  );
  const unmeasured = await campaign([
    index("C0", { "responsive.touch_targets": { status: "INCONCLUSIVE", reason: "not_run" } }),
  ]);
  assert.equal(unmeasured.outcome.terminal, "BLOCKED", "no change to the site supplies a result");
  assert.match(
    unmeasured.outcome.campaign.last_error ?? "",
    /responsive\.touch_targets \(unmeasured: a check did not run\)/,
  );
});

test("every version, changed or not, is reviewable when every required check passes, and only then", () => {
  for (const id of ["C0", "C1"]) {
    const reviewable = (entries: Record<string, Entry> = {}) =>
      isReviewable({ index: index(id, entries), ...FLAGS });
    assert.equal(reviewable(), true, id);
    for (const dimension of [
      ...HARD_GATE_DIMENSIONS,
      "visual.hierarchy",
      "visual.legibility",
      "visual.brand_distinction",
    ]) {
      // Not worse than the start, even better than it, and still a defect.
      for (const verdict of ["NON_REGRESSED", "IMPROVED"] as const)
        assert.equal(
          reviewable({ [dimension]: { status: "FAIL", verdict } }),
          false,
          `${id} ${dimension} FAIL ${verdict}`,
        );
      assert.equal(
        reviewable({ [dimension]: { status: "INCONCLUSIVE", reason: "not_run" } }),
        false,
        `${id} ${dimension} not run`,
      );
      const absent = index(id);
      absent.results = absent.results.filter((result) => result.dimension !== dimension);
      assert.equal(isReviewable({ index: absent, ...FLAGS }), false, `${id} ${dimension} absent`);
    }
  }
  assert.deepEqual(
    reviewBlockers({
      index: index("C1", { "visual.hierarchy": { status: "FAIL", verdict: "NON_REGRESSED" } }),
      ...FLAGS,
    }).map((blocker) => [blocker.subject, blocker.kind]),
    [["visual.hierarchy", "failed"]],
  );
});

test("a defect the start had too keeps an improved version out of review, and the campaign says so", async () => {
  const hierarchy: Record<string, Entry> = {
    "visual.hierarchy": { status: "FAIL", verdict: "NON_REGRESSED" },
  };
  const { outcome } = await campaign([
    index("C0", { ...GAPS, ...hierarchy }),
    index("C1", { ...FEWER_GAPS, ...hierarchy }),
  ]);
  assert.equal(outcome.campaign.champion?.candidate_id, "C1", "it still orders the candidates");
  assert.equal(outcome.terminal, "EXHAUSTED");
  assert.equal(outcome.escalation?.persistent_blocking_dimension, "visual.hierarchy");
});

test("a mix of failed and missing results is EXHAUSTED, not BLOCKED", async () => {
  const { outcome } = await campaign([
    index("C0", {
      "seo.internal_links": { status: "FAIL" },
      "seo.metadata": { status: "INCONCLUSIVE", reason: "not_run" },
    }),
  ]);
  assert.equal(outcome.terminal, "EXHAUSTED");
});

test("a first challenger that lost a measurement the start had is not crowned", async () => {
  const { outcome, events } = await campaign([
    index("C0", GAPS),
    index("C1", { ...FEWER_GAPS, "seo.metadata": { status: "INCONCLUSIVE", reason: "not_run" } }),
  ]);
  assert.equal(outcome.campaign.champion, null);
  assert.ok(
    events.includes("REJECT C1 (first challenger: no longer measured: seo.metadata)"),
    events.join("\n"),
  );
});

test("no campaign is REVIEWABLE without a review package", async () => {
  const passing = [index("C0")];
  const ready = await campaign(passing);
  assert.deepEqual([ready.outcome.terminal, ready.written], ["REVIEWABLE", true]);
  const none = await campaign(passing, {}, () => {}, null);
  assert.equal(none.outcome.terminal, "BLOCKED");
  assert.match(none.outcome.campaign.last_error ?? "", /can make no review package/);
  const broken = await campaign(
    passing,
    {},
    () => {},
    async () => {
      throw new Error("candidate C0 has no screenshots for a person to judge");
    },
  );
  assert.equal(broken.outcome.terminal, "BLOCKED");
  assert.equal(broken.outcome.campaign.reviewable, false);
  assert.match(broken.outcome.campaign.last_error ?? "", /no screenshots/);
});

test("undecided contrast alone does not block; contrast that did not run, or another undecided check, does", () => {
  const with_ = (dimension: string, reason: InconclusiveReason) =>
    isReviewable({
      index: index("C1", { [dimension]: { status: "INCONCLUSIVE", reason } }),
      ...FLAGS,
    });
  assert.equal(with_("accessibility.contrast", "undecided"), true);
  assert.equal(with_("accessibility.contrast", "not_run"), false);
  assert.equal(with_("responsive.touch_targets", "undecided"), false);
  assert.equal(with_("content.unsupported_claims", "undecided"), false);
});

test("the review page: failures first, then the questions, what is unmeasured, what changed, and contrast last, grouped", () => {
  const node = (route: string, viewport: string, target = "h1") => ({
    rule: "color-contrast",
    route,
    viewport,
    target,
    html: "<h1>",
    reason: "a background gradient",
    foreground: "rgb(1, 2, 3)",
    background: "linear-gradient(red, blue)",
  });
  const observed = (id: string, gaps: number, nodes: ReturnType<typeof node>[]) => {
    const reports = completeReports(["/", "/contact"]);
    reports.layout.findings = Array.from({ length: gaps }, (_, position) => ({
      check: "vertical-gap-excess" as const,
      severity: "warn" as const,
      route: "/",
      viewport: "mobile",
      selector: `s${position}`,
      detail: `gap ${position}`,
      measurements: {},
    }));
    reports.layout.findings.push({
      check: "font-not-shipped",
      severity: "fail",
      route: "/",
      viewport: "mobile",
      selector: "body",
      detail: "no font",
      measurements: {},
    });
    reports.siteQuality.errors = ["crashed"];
    reports.evidence.axe_detail?.[0]?.undecided.push(...nodes);
    return observeCandidate({
      candidate_id: id,
      expected: { routes: ["/", "/contact"] },
      ...reports,
    });
  };
  const SHOTS = ["home-desktop", "home-mobile", "contact-desktop", "contact-mobile"].map(
    (name) => `candidates/C1/evidence/screenshots/${name}.png`,
  );
  const start = observed("C0", 3, [node("/", "desktop")]);
  const current = observed("C1", 2, [
    node("/", "desktop"),
    node("/", "mobile"),
    node("/contact", "mobile"),
    node("/", "mobile", ".lede"),
  ]);
  const review = buildReviewPackage({
    index: buildQualityDeltaIndex({
      campaign_id: "rules",
      candidate_id: "C1",
      results: dimensionResultsFor({
        campaign_id: "rules",
        current,
        baseline: start,
        champion: null,
      }),
    }),
    observation: current,
    start,
    screenshots: SHOTS,
  });
  assert.deepEqual(
    review.failures.map((finding) => finding.check),
    ["font-not-shipped"],
  );
  assert.deepEqual(
    review.open_findings.map((finding) => finding.detail),
    ["gap 0", "gap 1"],
    "every open finding is handed over",
  );
  assert.ok(review.unmeasured.some((entry) => entry.dimension === "performance.asset_weight"));
  assert.ok(!review.unmeasured.some((entry) => /contrast|trust/.test(entry.dimension)));
  assert.deepEqual(review.against_start?.better, [
    { dimension: "visual.spacing", before: 3, after: 2 },
  ]);
  assert.deepEqual(review.against_start?.worse, []);
  assert.deepEqual(
    review.against_start?.new_undecided_contrast.map((group) => [
      group.target,
      group.places.length,
    ]),
    [
      ["h1", 2],
      [".lede", 1],
    ],
  );
  assert.equal(review.undecided_contrast.length, 2, "one row per element and colour");
  const text = renderReviewPackage(review);
  const order = [
    "## Failures a machine found",
    "## Questions only you can answer",
    "## Not measured",
    "## What changed against the starting version",
    "## Other open findings a machine measured",
    "## Contrast no machine could decide (2 element(s))",
  ].map((heading) => text.indexOf(heading));
  assert.ok(order.every((at) => at > 0));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
  assert.match(text, /\/ \(desktop\); \/, \/contact \(mobile\)/);
  assert.doesNotMatch(text, /not decided by a machine/);
  assert.match(text, /- \*\*Better\*\*: visual\.spacing \(3 finding\(s\) before, 2 now\)/);
  assert.throws(
    () => buildReviewPackage({ index: index("C1"), observation: current, start, screenshots: [] }),
    /no screenshots/,
  );
  // Every page on every screen, or nobody has seen the version.
  for (const absent of SHOTS)
    assert.throws(
      () =>
        buildReviewPackage({
          index: index("C1"),
          observation: current,
          start,
          screenshots: SHOTS.filter((path) => path !== absent),
        }),
      new RegExp(`no screenshot ${absent.split("/").at(-1)}`),
    );
  // Two addresses that read alike are two pages, each with its own pictures.
  const alike = {
    ...current,
    expected: { ...current.expected, routes: ["/services/roofing", "/services-roofing"] },
  };
  const shots = (route: string) =>
    alike.expected.viewports.map((viewport) => screenshotName(route, viewport));
  assert.throws(
    () =>
      buildReviewPackage({
        index: index("C1"),
        observation: alike,
        start,
        screenshots: shots("/services-roofing"),
      }),
    /no screenshot services-roofing-[0-9a-f]{8}-desktop\.png/,
  );
  assert.doesNotMatch(text, /Every required automatic check passed/, "it lists a failure");
  assert.match(text, /Not everything passed: 1 failure\(s\) and \d+ dimension\(s\)/);
  assert.match(text, /A review requires [^\n]*business\.fact_accuracy/);
  const page = (over: Partial<typeof review>) =>
    renderReviewPackage({ ...review, failures: [], unmeasured: [], ...over });
  assert.match(page({}), /Every required automatic check passed/);
  assert.match(
    page({ failures: review.failures }),
    /1 failure\(s\) and 0 .*None of them is on a check a review requires/,
  );
  assert.doesNotMatch(page({ unmeasured: review.unmeasured }), /Every required automatic check/);
});

test("a version that lost a measurement does not replace one that passed it", () => {
  const improved: Record<string, Entry> = {
    "visual.spacing": { status: "PASS", verdict: "IMPROVED" },
  };
  const promote = (entries: Record<string, Entry>) =>
    evaluateChampionPromotion({
      challenger: index("C2", { ...improved, ...entries }),
      champion: index("C1", GAPS),
      target_dimension: "visual.spacing",
    });
  assert.equal(promote({}).promote, true);
  const lost = promote({ "seo.metadata": { status: "INCONCLUSIVE", reason: "not_run" } });
  assert.equal(lost.promote, false);
  assert.deepEqual(lost.reasons, ["no longer measured: seo.metadata"]);
});

test("a campaign or a result of the first rules is refused, and its record is left as it was", async () => {
  const { sha256Hex } = await import("../../src/campaigns/semantic-digest.js");
  await assert.rejects(
    campaign([index("C0")], {}, (manifest) => {
      delete manifest.rules_version;
      const { integrity: _integrity, ...payload } = manifest;
      manifest.integrity = {
        algorithm: "sha256",
        payload_digest: sha256Hex(JSON.stringify(payload)),
      };
    }),
    /campaign rules was judged under website-bot\.campaign-rules\/v1/,
  );
  const old = index("C0");
  delete old.rules_version;
  assert.throws(() => isReviewable({ index: old, ...FLAGS }), /never compared/);
  assert.throws(
    () =>
      evaluateChampionPromotion({
        challenger: index("C1"),
        champion: old,
        target_dimension: "visual.spacing",
      }),
    /never compared/,
  );
});
