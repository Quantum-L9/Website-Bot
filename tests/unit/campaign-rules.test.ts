// L9_META: layer=test, role=campaign_rules, status=active, version=1.0.0
//
// Campaign rules v2 (design contract section 9 and 10): a campaign improves until no useful change or
// budget is left, then the best version meets the review gate. The clean starting version has its own
// rule. A person decides trust and the contrast nodes axe could not; neither is a pass.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
import { observeCandidate } from "../../src/campaigns/site-quality-dimensions.js";
import {
  type CampaignBudget,
  type InconclusiveReason,
  NothingLeftToChangeError,
  type QualityDeltaIndex,
  type QualityVerdict,
} from "../../src/campaigns/types.js";
import { completeReports } from "../helpers/campaignReports.js";

type Entry =
  | { status: "PASS" | "FAIL"; verdict?: QualityVerdict | null }
  | { status: "INCONCLUSIVE"; reason?: InconclusiveReason };

/** Every required dimension passes and matches the start, except the ones given. */
function index(id: string, entries: Record<string, Entry> = {}): QualityDeltaIndex {
  const given: Record<string, Entry> = {
    ...Object.fromEntries(
      [...HARD_GATE_DIMENSIONS, "visual.hierarchy"].map((name) => [name, { status: "PASS" }]),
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
      },
    }).catch((error: Error) => {
      assert.equal(readFileSync(join(root, "campaign-manifest.json"), "utf8"), before);
      throw error;
    });
    return { outcome, events };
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

test("the clean starting version is reviewable when every required check passes, and only then", () => {
  const clean = (entries: Record<string, Entry> = {}) =>
    isReviewable({ index: index("C0", entries), is_baseline: true, ...FLAGS });
  assert.equal(clean(), true);
  for (const dimension of [...HARD_GATE_DIMENSIONS, "visual.hierarchy"]) {
    assert.equal(clean({ [dimension]: { status: "FAIL" } }), false, `${dimension} FAIL`);
    assert.equal(
      clean({ [dimension]: { status: "INCONCLUSIVE", reason: "not_run" } }),
      false,
      `${dimension} not run`,
    );
    const absent = index("C0");
    absent.results = absent.results.filter((result) => result.dimension !== dimension);
    assert.equal(
      isReviewable({ index: absent, is_baseline: true, ...FLAGS }),
      false,
      `${dimension} absent`,
    );
  }
  // A changed version is still compared with the start.
  assert.equal(isReviewable({ index: index("C0"), ...FLAGS }), false);
  assert.equal(isReviewable({ index: index("C1"), ...FLAGS }), true);
  assert.deepEqual(
    reviewBlockers({
      index: index("C1", { "visual.hierarchy": { status: "FAIL", verdict: "REGRESSED" } }),
      ...FLAGS,
    }).map((blocker) => [blocker.subject, blocker.kind]),
    [["visual.hierarchy", "regressed"]],
  );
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

test("a person gets trust with the screenshots and every undecided contrast node with its colours", () => {
  const reports = completeReports(["/"]);
  const node = {
    rule: "color-contrast",
    route: "/",
    viewport: "mobile",
    target: "h1",
    html: "<h1>",
    reason: "a background gradient",
    foreground: "rgb(1, 2, 3)",
    background: "linear-gradient(red, blue)",
  };
  reports.evidence.axe_detail?.[1]?.undecided.push(node);
  const observation = observeCandidate({
    candidate_id: "C1",
    expected: { routes: ["/"] },
    ...reports,
  });
  const review = buildReviewPackage({
    index: index("C1"),
    observation,
    screenshots: ["candidates/C1/evidence/screenshots/home-mobile.png"],
  });
  assert.deepEqual(review.undecided_contrast, [node]);
  assert.equal(review.questions[0]?.dimension, "conversion.trust_visibility");
  assert.deepEqual(review.questions[0]?.screenshots, review.screenshots);
  const page = renderReviewPackage(review);
  assert.match(page, /home-mobile\.png/);
  assert.match(
    page,
    /\| \/ \| mobile \| `h1` \| rgb\(1, 2, 3\) \| linear-gradient\(red, blue\) \|/,
  );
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
  assert.throws(() => isReviewable({ index: old, is_baseline: true, ...FLAGS }), /never compared/);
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
