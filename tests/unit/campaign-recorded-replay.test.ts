// L9_META: layer=test, role=recorded_campaign_replay, status=active, version=1.0.0
//
// The nine recorded campaigns (docs/evidence/campaign-12 to 14) run again under rules v3, from what
// each one recorded: its proposals in order and the layout findings of every candidate. The records
// end under rules v1 and are not compared with these results; the replay shows what the rules change.
//
//   as recorded   the checks added since then never ran on those builds, so they are missing. No
//                 campaign can be reviewed: a check that did not run is not a pass.
//   checks pass   the same campaign on the assumption that every check added since then passes. This
//                 isolates the rules: it is not a claim about those builds.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  atomicWriteManifest,
  buildCampaignManifest,
} from "../../src/campaigns/campaign-manifest.js";
import type { EvaluatedReports, Proposal } from "../../src/campaigns/compiler-deps.js";
import { buildCandidateMutationPlan } from "../../src/campaigns/mutation-plan.js";
import { buildQualityDeltaIndex } from "../../src/campaigns/quality-delta-index.js";
import { runCampaign } from "../../src/campaigns/runner.js";
import {
  dimensionResultsFor,
  observeCandidate,
} from "../../src/campaigns/site-quality-dimensions.js";
import { NothingLeftToChangeError, type RunnerTerminalState } from "../../src/campaigns/types.js";
import type { LayoutCheckId, LayoutFinding } from "../../src/validation/rendered-layout/checks.js";
import {
  type CompleteReports,
  completeReports,
  emptyReviewPackage,
} from "../helpers/campaignReports.js";

const ROUTES = ["/", "/crm-transformation", "/revops", "/how-it-works", "/contact"];
type Findings = Record<
  string,
  { counts: Partial<Record<LayoutCheckId, number>>; excess_px: Partial<Record<string, number>> }
>;

interface Expected {
  dir: string;
  /** The recorded end, under rules v1. */
  recorded: RunnerTerminalState;
  champion: string | null;
  as_recorded: RunnerTerminalState;
  checks_pass: RunnerTerminalState;
  /** Why the end changed, or why it did not. */
  why: string;
}

const NOTHING_LEFT =
  "v1 called an empty catalog BLOCKED; v3 asks whether the best version can be reviewed";
const BUDGET =
  "v1 ended EXHAUSTED on a used-up budget; v3 asks whether the best version can be reviewed";
const CAMPAIGNS: Expected[] = [
  ...[
    ["campaign-12/20261217-autonomy-episode", "C6"],
    ["campaign-12/20261217-interrupt-resume", "C6"],
    ["campaign-12/20261217-v2-control", "C2"],
    ["campaign-12/20261217-v2-transfer", "C2"],
    ["campaign-13/20261219-qap-v2-episode", "C2"],
    ["campaign-14/20261220-qap-v3-episode", "C2"],
  ].map(([dir, champion]) => ({
    dir: dir as string,
    champion: champion as string,
    recorded: "BLOCKED" as const,
    as_recorded: "BLOCKED" as const,
    checks_pass: "REVIEWABLE" as const,
    why: NOTHING_LEFT,
  })),
  ...["campaign-13/20261219-qap-v1-episode", "campaign-13/20261219-live-vs-compiled"].map(
    (dir) => ({
      dir,
      champion: "C4",
      recorded: "EXHAUSTED" as const,
      as_recorded: "BLOCKED" as const,
      checks_pass: "REVIEWABLE" as const,
      why: BUDGET,
    }),
  ),
  {
    dir: "campaign-12/20261217-inferior-candidate",
    champion: null,
    recorded: "EXHAUSTED",
    as_recorded: "EXHAUSTED",
    checks_pass: "EXHAUSTED",
    why: "the only candidate was worse and the start still fails responsive.navigation: no change",
  },
];

const receipt = <T>(dir: string, file: string): T =>
  JSON.parse(readFileSync(join("docs/evidence", dir, "receipts", file), "utf8")) as T;

/** live-vs-compiled ran the qap-v1 episode again: same proposals, and no findings of its own. */
function findingsOf(dir: string): Findings {
  if (existsSync(join("docs/evidence", dir, "receipts/findings.json")))
    return receipt(dir, "findings.json");
  const twin = "campaign-13/20261219-qap-v1-episode";
  assert.deepEqual(receipt(dir, "proposals.json"), receipt(twin, "proposals.json"));
  return receipt(twin, "findings.json");
}

/** The recorded counts and total overrun, as the layout report that would give them. */
function layoutOf(recorded: Findings[string]) {
  const layout = structuredClone(completeReports(ROUTES).layout);
  layout.findings = Object.entries(recorded.counts).flatMap(([check, count]) =>
    Array.from(
      { length: count ?? 0 },
      (_, position): LayoutFinding => ({
        check: check as LayoutCheckId,
        severity: check === "vertical-gap-excess" ? "warn" : "fail",
        route: "/",
        viewport: "mobile",
        selector: `recorded:${position}`,
        detail: "recorded",
        measurements: {
          gap_px: 200 + (position === 0 ? (recorded.excess_px[check] ?? 0) : 0),
          limit_px: 200,
        },
      }),
    ),
  );
  return layout;
}

/**
 * What those builds were measured with: the gates passed, so every rendered-site check of the time
 * did. Section order and required links were never asked, axe's answers per rule were not kept, the
 * page-acceptance probe did not exist, and the motion probe only did for campaign 14.
 */
function measuredThen(complete: CompleteReports, dir: string): Partial<EvaluatedReports> {
  const { axe_detail: _axe, discoverability, rendered_site, ...evidence } = complete.evidence;
  const notAsked = new Set(["blueprint_section_order", "required_internal_links"]);
  for (const page of rendered_site?.routes ?? [])
    page.checks = page.checks.filter((check) => !notAsked.has(check.name));
  return {
    evidence: { ...evidence, discoverability, rendered_site },
    acceptance: null,
    ...(dir.startsWith("campaign-14/") ? {} : { motion: null }),
  };
}

async function replay(expected: Expected, checksAddedSince: "missing" | "pass") {
  const { proposals } = receipt<{ proposals: Proposal[] }>(expected.dir, "proposals.json");
  const summary = receipt<{ terminal: string; champion: string | null }>(
    expected.dir,
    "run-summary.json",
  );
  assert.equal(summary.terminal, expected.recorded);
  assert.equal(summary.champion, expected.champion);
  const findings = findingsOf(expected.dir);
  const observe = (id: string) => {
    const complete = completeReports(ROUTES);
    const recorded = findings[id];
    assert.ok(recorded, id);
    const reports: EvaluatedReports = {
      ...complete,
      layout: layoutOf(recorded),
      ...(checksAddedSince === "missing" ? measuredThen(complete, expected.dir) : {}),
    };
    return observeCandidate({ candidate_id: id, expected: { routes: ROUTES }, ...reports });
  };
  const root = mkdtempSync(join(tmpdir(), "campaign-replay-"));
  try {
    atomicWriteManifest(
      root,
      buildCampaignManifest({
        campaign_id: "replay",
        source_url: "recorded",
        site_slug: "replay",
        context_signature: {} as never,
        budget: {
          max_candidate_builds: proposals.length + (expected.recorded === "EXHAUSTED" ? 0 : 1),
        },
      }),
    );
    let champion = "C0";
    let next = 0;
    return await runCampaign({
      campaignRoot: root,
      until: "reviewable",
      deps: {
        async evaluateCandidate(id) {
          return buildQualityDeltaIndex({
            campaign_id: "replay",
            candidate_id: id,
            results: dimensionResultsFor({
              campaign_id: "replay",
              current: observe(id),
              baseline: observe("C0"),
              champion: observe(champion),
            }),
          });
        },
        async retrieveLearnings() {
          return [];
        },
        async proposeMutation({ campaign }) {
          champion = campaign.champion?.candidate_id ?? "C0";
          const proposal = proposals[next];
          next += 1;
          if (!proposal)
            throw new NothingLeftToChangeError("the recorded campaign proposed no more");
          assert.equal(proposal.parent_candidate_id, champion, "the recorded promotions hold");
          return buildCandidateMutationPlan({
            candidate_id: proposal.candidate_id,
            parent_candidate_id: champion,
            layer: "PRESENTATION",
            target_paths: proposal.changed.map((path) => `presentation.${path}`),
            forbidden_paths: ["content"],
            unchanged_contract: ["semantic_spec"],
            primary_dimension: proposal.primary_dimension,
            guardrail_dimensions: ["conversion.primary_cta"],
            expected_causal_path: ["presentation-spec"],
            expected_effects: { [proposal.primary_dimension]: "IMPROVED" },
            confidence_before: 0.5,
            inherited_artifacts: {},
            experimental_control: { inherited_exact: [], changed: proposal.changed },
            mutation_signature: {
              layer: "PRESENTATION",
              archetype: "*",
              component: proposal.mutation_id,
              operation_class: proposal.mutation_id,
              dimensions: {
                target: [proposal.primary_dimension],
                guardrails: ["conversion.primary_cta"],
              },
              context: { vertical: "x", conversion_model: "x", mobile_priority: "high" },
            },
          });
        },
        async buildIncrementally() {
          return { buildRef: null };
        },
        async runCheapestAdequateTests() {
          return { viable: true };
        },
        async reviewPackage(id) {
          return emptyReviewPackage(id);
        },
      },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("all nine recorded campaigns are replayed", () => {
  assert.equal(new Set(CAMPAIGNS.map((campaign) => campaign.dir)).size, 9);
});

for (const expected of CAMPAIGNS)
  test(`${expected.dir}: ${expected.recorded} becomes ${expected.checks_pass} (${expected.why})`, async () => {
    const passing = await replay(expected, "pass");
    assert.equal(passing.terminal, expected.checks_pass, passing.campaign.last_error ?? "");
    assert.equal(passing.campaign.champion?.candidate_id ?? null, expected.champion);

    const missing = await replay(expected, "missing");
    assert.equal(missing.terminal, expected.as_recorded, missing.campaign.last_error ?? "");
    assert.equal(missing.campaign.champion?.candidate_id ?? null, expected.champion);
    for (const dimension of [
      "architecture.section_conformance",
      "content.unsupported_claims",
      "conversion.primary_cta",
      "responsive.touch_targets",
      "seo.internal_links",
    ])
      assert.ok(
        missing.campaign.last_error?.includes(`${dimension} (unmeasured`),
        `${dimension} is named: ${missing.campaign.last_error}`,
      );
  });
