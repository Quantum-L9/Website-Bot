// L9_META: layer=test, role=c12_learning_transfer, status=active, version=1.0.0
//
// Campaign 12 PR 4: a learning crosses to another campaign only when it names a catalog
// mutation, its outcome was measured, and it carries no other client's identity.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { clientIdentities } from "../../scripts/validate-l9-boundaries.mjs";
import { appendLearningEvent } from "../../src/campaigns/campaign-files.js";
import {
  atomicWriteManifest,
  buildCampaignManifest,
} from "../../src/campaigns/campaign-manifest.js";
import { buildLearningEvent } from "../../src/campaigns/learning-event.js";
import { transferableLearnings, transferDecision } from "../../src/campaigns/learning-transfer.js";
import type { LearningEvent } from "../../src/campaigns/types.js";

const IDENTITIES = clientIdentities(process.cwd());

function event(overrides: {
  id: string;
  hypothesis?: string;
  outcome?: LearningEvent["outcome"];
  page?: string;
}): LearningEvent {
  return buildLearningEvent({
    learning_id: overrides.id,
    campaign_id: "c12-source",
    candidate_id: "C2",
    parent_candidate_id: "C1",
    context: {
      vertical: "b2b-services",
      page_archetype: overrides.page ?? "/",
      component: "vertical-gap-excess",
      viewport: "desktop",
      quality_dimension: "visual.spacing",
    },
    hypothesis: overrides.hypothesis ?? "presentation-mutation:rhythm-step-down on visual.spacing",
    mutation_ref: null,
    before: { quality_result: "FAIL" },
    after: { quality_result: "IMPROVED" },
    side_effects: {},
    outcome: overrides.outcome ?? "CONFIRMED_FOR_CAMPAIGN",
    scope_recommendation: "SITE_CAMPAIGN",
    evidence_refs: ["candidates/C2/observation.json"],
  });
}

void test("a generic, measured catalog learning crosses to another client", () => {
  const decision = transferDecision(
    event({ id: "LE-1" }),
    "supplementalinsurancepros_com",
    IDENTITIES,
  );
  assert.equal(decision.transferred, true, decision.reason);
});

void test("a learning carrying another client's identity never crosses, but stays usable by that client", () => {
  // QAP's business name in a field: a tenant literal.
  const leaky = event({ id: "LE-2", page: "/quantum ai partners/contact" });
  const elsewhere = transferDecision(leaky, "supplementalinsurancepros_com", IDENTITIES);
  assert.equal(elsewhere.transferred, false);
  assert.match(elsewhere.reason, /identity literal of quantumaipartners_com/);
  assert.equal(transferDecision(leaky, "quantumaipartners_com", IDENTITIES).transferred, true);
});

void test("free-form hypotheses, unknown mutations and unmeasured outcomes stay in their campaign", () => {
  const cases: Array<[LearningEvent, RegExp]> = [
    [
      event({ id: "LE-3", hypothesis: "make the hero feel more premium" }),
      /not a catalog mutation/,
    ],
    [
      event({ id: "LE-4", hypothesis: "presentation-mutation:invented-step on visual.spacing" }),
      /not a catalog mutation/,
    ],
    [
      event({
        id: "LE-5",
        hypothesis: "presentation-mutation:rhythm-step-down on visual.hierarchy",
      }),
      /different dimensions/,
    ],
    [event({ id: "LE-6", outcome: "INCONCLUSIVE" }), /not measured/],
  ];
  for (const [learning, reason] of cases) {
    const decision = transferDecision(learning, "supplementalinsurancepros_com", IDENTITIES);
    assert.equal(decision.transferred, false, learning.learning_id);
    assert.match(decision.reason, reason);
  }
});

void test("transferableLearnings reads campaign roots and records every decision", () => {
  const source = mkdtempSync(join(tmpdir(), "c12-transfer-"));
  try {
    const manifest = buildCampaignManifest({
      campaign_id: "c12-source",
      source_url: "compiler:x",
      site_slug: "x",
      context_signature: {} as never,
    });
    atomicWriteManifest(source, manifest);
    appendLearningEvent(source, event({ id: "LE-7" }));
    appendLearningEvent(source, event({ id: "LE-8", hypothesis: "free text" }));
    const { learnings, decisions } = transferableLearnings({
      sources: [source],
      targetClient: "supplementalinsurancepros_com",
      identities: IDENTITIES,
    });
    assert.deepEqual(
      learnings.map((l) => l.learning_id),
      ["LE-7"],
    );
    assert.deepEqual(
      decisions.map((d) => [d.learning_id, d.transferred]),
      [
        ["LE-7", true],
        ["LE-8", false],
      ],
    );
    // A verdict of older rules measured something else: it does not even order this run.
    rmSync(join(source, "campaign-manifest.json"));
    const old = transferableLearnings({
      sources: [source],
      targetClient: "supplementalinsurancepros_com",
      identities: IDENTITIES,
    });
    assert.deepEqual(old.learnings, []);
    assert.match(old.decisions[0]?.reason ?? "", /recorded under website-bot\.campaign-rules\/v1/);
    assert.throws(
      () =>
        transferableLearnings({
          sources: [join(source, "missing")],
          targetClient: "x",
          identities: IDENTITIES,
        }),
      /no campaign-learning\.json/,
    );
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});
