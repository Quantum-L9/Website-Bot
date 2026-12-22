// L9_META: layer=source, role=tracked_file, status=active, version=1.0.0
//
// Campaign 7 test matrix J (§16/§17): receipt emission requires every piece
// of runtime evidence; validation enforces the impossibility matrix (10
// donors, zero-LLM counters, 100% required visual slots, no unexplained
// asset loss, visual QA for end-to-end). Plus the redesign plan topology and
// the fail-closed credential gate.

import assert from "node:assert/strict";
import test from "node:test";
import { FIRST_PARTY_AUTHORITY_SCHEMA } from "@quantum-l9/bot-interop";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  emitRedesignExecutionIntegrityReceipt,
  type RedesignExecutionIntegrityReceipt,
  validateRedesignExecutionIntegrityReceipt,
} from "../../src/pipeline/evidence/RedesignExecutionIntegrityReceipt.js";
import {
  buildFactoryExecutionPlan,
  mandatoryStagesFor,
} from "../../src/pipeline/FactoryExecutionPlan.js";
import { CompetitiveIntelligenceStage } from "../../src/stages/CompetitiveIntelligenceStage.js";
import {
  BUILD_ID,
  CLIENT_ID,
  makeDonorEvidence,
  makeLandscape,
  makeSeoBlueprint,
  makeWebsiteBlueprint,
} from "./redesign-fixtures.js";

// Legacy assembly is retired (M5-RET-ASM): every plan names its compiler realization. This
// request pins no SEO-Bot content package, so both intents can plan on it.
const REALIZATION = {
  mode: "semantic-compiler" as const,
  requestPath: "semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
};

function completeCtx(overrides?: Partial<BuildContext>): BuildContext {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  return {
    buildId: BUILD_ID,
    clientId: CLIENT_ID,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    competitiveLandscape: landscape,
    websiteBlueprint: blueprint,
    seoContentBlueprint: seoBlueprint,
    pageContentContract: {
      artifact_id: `page_content_contract:${"1".repeat(64)}`,
      integrity: { algorithm: "sha256", payload_digest: "1".repeat(64) },
    },
    structuredContentPackage: {
      artifact_id: `structured_content_package:${"2".repeat(64)}`,
      integrity: { algorithm: "sha256", payload_digest: "2".repeat(64) },
    },
    acceptedDonors: Array.from({ length: 10 }, (_, index) =>
      makeDonorEvidence(`donor-${index}.example.com`),
    ),
    redesignCounters: {
      pageContentContractLlmCalls: 0,
      legacyContentGenerationCalls: 0,
      redesignSchemaLlmCalls: 0,
    },
    sourceAssetDecisions: [
      { assetPath: "/tmp/a.png", decision: "SELECTED", reason: "slot", slotId: "/:hero" },
    ],
    imageAssetPlan: {
      schema: "website-bot.image-asset-plan/v1",
      version: "1.0.0",
      assets: [
        {
          slotId: "/:hero",
          placement: "/:hero",
          required: true,
          resolution: { source: "source-site", candidateId: "a" },
        },
      ],
    },
    sourceSiteManifest: { images: [{ id: "a" }] },
    stageResults: new Map([
      ["seo-build-intelligence-preflight", { ok: true }],
      ["competitive-intelligence", { ok: true }],
    ]),
    seoBuildIntelligencePreflight: {
      status: "ready",
      service: "SEO-Bot",
      version: "2.1.0",
      bot_interop_version: "1.1.0",
      llm_router_version: "1.3.0",
      capabilities: {
        competitive_landscape: true,
        seo_content_blueprint: true,
        structured_content: true,
      },
      configuration: { dataforseo_configured: true, llm_provider_configured: true },
    },
    qualityEvidence: { seoBaseline: "pending", visualQa: "passed" },
    ...overrides,
  } as unknown as BuildContext;
}

void test("a complete redesign run emits a valid receipt", () => {
  const receipt = emitRedesignExecutionIntegrityReceipt(completeCtx());
  validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: false });
  assert.equal(receipt.qualified_donor_count, 10);
  assert.equal(receipt.counters.page_content_contract_llm_calls, 0);
  assert.equal(receipt.visual.required_visual_slots_filled_pct, 100);
});

void test("end-to-end convergence requires passed visual QA (golden run #60)", () => {
  const receipt = emitRedesignExecutionIntegrityReceipt(completeCtx());
  // "passed" is the EvidenceGateStatus success value (ReleaseReceipt
  // SSOT); "verified" is not a valid status.
  assert.doesNotThrow(() =>
    validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: true }),
  );
  const failed = { ...receipt, visual_qa: { status: "skipped" as const } };
  assert.throws(
    () => validateRedesignExecutionIntegrityReceipt(failed, { requireVisualQa: true }),
    /visual_qa must be passed/,
  );
});

void test("missing evidence is FAIL, not default (each field)", () => {
  const fields = [
    "competitiveLandscape",
    "acceptedDonors",
    "seoContentBlueprint",
    "pageContentContract",
    "structuredContentPackage",
    "redesignCounters",
    "sourceAssetDecisions",
    "imageAssetPlan",
  ] as const;
  for (const field of fields) {
    const ctx = completeCtx({ [field]: undefined } as never);
    assert.throws(
      () => emitRedesignExecutionIntegrityReceipt(ctx),
      (error: unknown) =>
        error instanceof BuildError && error.code === "REDESIGN_PIPELINE_INCOMPLETE",
      `emitter must fail when ${field} is missing`,
    );
  }
});

function validReceipt(): RedesignExecutionIntegrityReceipt {
  return emitRedesignExecutionIntegrityReceipt(completeCtx());
}

void test("not_requested is valid only with zero donors and no landscape", () => {
  const record = {
    schema: FIRST_PARTY_AUTHORITY_SCHEMA,
    market_research: "not_requested" as const,
    domain_spec_digest: "a".repeat(64),
    donor_count: 0 as const,
  };
  const receipt = emitRedesignExecutionIntegrityReceipt(
    completeCtx({
      firstPartyAuthority: record,
      competitiveLandscape: undefined,
      acceptedDonors: [],
    }),
  );
  validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: false });
  assert.equal(receipt.market_research, "not_requested");
  assert.equal(receipt.qualified_donor_count, 0);
  assert.equal(receipt.competitive_landscape, undefined);
  assert.equal(receipt.donors.length, 0);

  const withDonorCount = { ...receipt, qualified_donor_count: 1 };
  assert.throws(
    () => validateRedesignExecutionIntegrityReceipt(withDonorCount, { requireVisualQa: false }),
    /qualified_donor_count must be 0/,
  );
  const withLandscape = {
    ...receipt,
    competitive_landscape: {
      artifact_id: "competitive_landscape:abc",
      payload_digest: "a".repeat(64),
    },
  };
  assert.throws(
    () => validateRedesignExecutionIntegrityReceipt(withLandscape, { requireVisualQa: false }),
    /must not carry a landscape artifact/,
  );
});

void test("receipt validation rejects nine donors", () => {
  const receipt = validReceipt();
  receipt.qualified_donor_count = 9;
  receipt.donors = receipt.donors.slice(0, 9);
  assert.throws(() =>
    validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: false }),
  );
});

void test("receipt validation rejects a donor without screenshots", () => {
  const receipt = validReceipt();
  receipt.donors[3].screenshots = 0;
  assert.throws(() =>
    validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: false }),
  );
});

void test("receipt validation rejects nonzero LLM counters", () => {
  for (const key of [
    "page_content_contract_llm_calls",
    "legacy_content_generation_calls",
    "redesign_schema_llm_calls",
  ] as const) {
    const receipt = validReceipt();
    receipt.counters[key] = 1;
    assert.throws(
      () => validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: false }),
      (error: unknown) =>
        error instanceof BuildError && error.code === "REDESIGN_PIPELINE_INCOMPLETE",
      `nonzero ${key} must fail`,
    );
  }
});

void test("receipt validation rejects required visual slots below 100%", () => {
  const receipt = validReceipt();
  receipt.visual.required_visual_slots_filled_pct = 50;
  assert.throws(() =>
    validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: false }),
  );
});

void test("receipt validation requires passed visual QA for end-to-end under blocking enforcement", () => {
  const receipt = validReceipt();
  receipt.visual_qa.status = "pending";
  receipt.visual_qa.enforcement = "blocking";
  validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: false });
  assert.throws(() =>
    validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: true }),
  );
});

void test("ADR-0021: advisory enforcement records a failed visual QA for a non-production run; production still requires a pass", () => {
  const receipt = validReceipt();
  // Emitted under the default (advisory) setting, not for production.
  assert.equal(receipt.visual_qa.enforcement, "advisory");
  assert.equal(receipt.visual_qa.production, false);
  receipt.visual_qa.status = "failed";
  assert.doesNotThrow(() =>
    validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: true }),
  );
  receipt.visual_qa.production = true;
  assert.throws(
    () => validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: true }),
    /under blocking judge enforcement or for production/,
  );
  // A receipt that does not say which enforcement applied is held to blocking.
  receipt.visual_qa = { status: "failed" };
  assert.throws(() =>
    validateRedesignExecutionIntegrityReceipt(receipt, { requireVisualQa: true }),
  );
});

// ---- Redesign plan topology (matrix B) -------------------------------------

void test("REDESIGN_IMPROVE plans replace legacy content/schema stages and add the redesign chain", () => {
  const plan = buildFactoryExecutionPlan({
    mode: "end-to-end",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
    buildIntent: "REDESIGN_IMPROVE",
  });
  const names = plan.stages.map((stage) => stage.name);
  assert.ok(names.includes("competitive-intelligence"));
  assert.ok(names.includes("redesign-content-authority"));
  assert.ok(names.includes("structured-content-projection"));
  assert.ok(names.includes("redesign-schema-serializer"));
  assert.ok(names.includes("redesign-integrity-receipt"));
  assert.ok(!names.includes("content-generation"), "legacy content authority must be ABSENT");
  assert.ok(!names.includes("schema-generator"), "legacy schema authority must be ABSENT");
  for (const stage of [
    "competitive-intelligence",
    "redesign-content-authority",
    "structured-content-projection",
    "redesign-schema-serializer",
    "redesign-integrity-receipt",
  ]) {
    assert.ok(plan.mandatoryStages.includes(stage), `${stage} must be mandatory`);
  }
});

void test("COPY plans are unchanged: legacy stages present, redesign stages absent", () => {
  const plan = buildFactoryExecutionPlan({
    mode: "end-to-end",
    specPath: "fixtures/ci-test-spec.yaml",
    realization: REALIZATION,
    buildIntent: "COPY",
  });
  const names = plan.stages.map((stage) => stage.name);
  assert.ok(names.includes("content-generation"));
  assert.ok(names.includes("schema-generator"));
  assert.ok(!names.includes("competitive-intelligence"));
  assert.ok(!names.includes("redesign-content-authority"));
});

void test("mandatory redesign stages cannot be skipped", () => {
  for (const stage of ["competitive-intelligence", "redesign-content-authority"]) {
    assert.throws(
      () =>
        buildFactoryExecutionPlan({
          mode: "end-to-end",
          specPath: "fixtures/ci-test-spec.yaml",
          realization: REALIZATION,
          buildIntent: "REDESIGN_IMPROVE",
          skipStages: [stage],
        }),
      (error: unknown) => error instanceof BuildError && error.code === "VALIDATION_FAILED",
    );
  }
});

void test("mandatoryStagesFor keeps COPY semantics byte-identical to the legacy list", () => {
  assert.deepEqual(mandatoryStagesFor("end-to-end", "COPY"), mandatoryStagesFor("end-to-end"));
  assert.ok(mandatoryStagesFor("end-to-end", "COPY").includes("content-generation"));
});

// ---- Credential gate (matrix B) ---------------------------------------------

// The preflight-evidence gate is checked first (see the preflight suite); this
// ctx carries that evidence so the credential gate itself is what is asserted.
void test("missing SEO-Bot credentials fail closed with COMPETITIVE_INTELLIGENCE_REQUIRED", async () => {
  const savedUrl = process.env.SEO_BOT_URL;
  const savedKey = process.env.SEO_BOT_API_KEY;
  delete process.env.SEO_BOT_URL;
  delete process.env.SEO_BOT_API_KEY;
  try {
    const ctx = completeCtx({
      domainSpec: {
        client_id: CLIENT_ID,
        business_name: "Test",
        vertical: "test",
        geography: { states: ["TN"], primary_state: "TN" },
        design: { status: "pending" },
        routes: [{ slug: "/", title: "Home", components: ["hero"] }],
        market_research: "requested",
      },
    });
    await assert.rejects(
      () => new CompetitiveIntelligenceStage().run(ctx),
      (error: unknown) =>
        error instanceof BuildError && error.code === "COMPETITIVE_INTELLIGENCE_REQUIRED",
    );
  } finally {
    if (savedUrl !== undefined) process.env.SEO_BOT_URL = savedUrl;
    if (savedKey !== undefined) process.env.SEO_BOT_API_KEY = savedKey;
  }
});
