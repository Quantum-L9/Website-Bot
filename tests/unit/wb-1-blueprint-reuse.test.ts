// L9_META: layer=test, role=resume_blueprint_reuse_contract, status=active, version=1.0.0
//
// Campaign 8 WB-1 (RC1) scope item 2: a resumed redesign must not re-buy the
// SEOContentBlueprint. When the blueprint and the page content contract were
// persisted but the structured-content package was not (the package request
// failed or the run died during it), the resume reuses the blueprint and the
// contract and requests only the package. A persisted blueprint is reused
// only after the lineage checks a fresh one passes.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import {
  type PageContentContractArtifact,
  refForArtifact,
  type StructuredContentPackageArtifact,
  sealIntelligenceArtifact,
  WEBSITE_INTELLIGENCE_SCHEMAS,
} from "@quantum-l9/bot-interop";
import { compilePageContentContract } from "../../src/intelligence/compile-page-content-contract.js";
import type {
  SeoBuildIntelligencePort,
  StructuredContentRequest,
} from "../../src/intelligence/SeoBuildIntelligencePort.js";
import { verifiedBusinessFactsFromSpec } from "../../src/intelligence/verified-business-facts.js";
import { type BuildContext, clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { persistRedesignArtifact } from "../../src/pipeline/evidence/RedesignIntelligenceArtifacts.js";
import { RedesignContentAuthorityStage } from "../../src/stages/RedesignContentAuthorityStage.js";
import {
  BUILD_ID,
  CLIENT_ID,
  makeLandscape,
  makeSeoBlueprint,
  makeSeoRoute,
  makeWebsiteBlueprint,
} from "./redesign-fixtures.js";

function ctxFor(): BuildContext {
  return {
    buildId: BUILD_ID,
    clientId: CLIENT_ID,
    dryRun: false,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    resume: true,
    seoBuildIntelligencePreflight: { status: "ready" },
    domainSpec: {
      client_id: CLIENT_ID,
      business_name: "Redesign Test",
      vertical: "test",
      geography: { states: ["NC"], primary_state: "NC" },
      design: { status: "pending" },
      routes: [{ slug: "/", title: "Home", components: ["hero"] }],
      seo_contract: { target_keywords: ["test query"] },
      market_research: "requested",
    },
    stageResults: new Map(),
  } as unknown as BuildContext;
}

/** The contract the stage itself compiles for this spec (same inputs and business facts). */
function contractFor(
  ctx: BuildContext,
  blueprint: ReturnType<typeof makeWebsiteBlueprint>,
  seoBlueprint: ReturnType<typeof makeSeoBlueprint>,
): PageContentContractArtifact {
  return sealIntelligenceArtifact({
    artifact_type: "page_content_contract",
    client_id: CLIENT_ID,
    build_id: BUILD_ID,
    producer: { repo: "Website-Bot", version: "1.0.0" },
    input_refs: [refForArtifact(blueprint), refForArtifact(seoBlueprint)],
    payload: compilePageContentContract({
      websiteBlueprint: blueprint,
      seoBlueprint,
      businessFacts: verifiedBusinessFactsFromSpec(ctx.domainSpec),
      compilerVersion: "1.0.0",
    }),
  });
}

/** SEO-Bot's answer: a passing package with one section per contract route. */
function packageFor(contract: PageContentContractArtifact): StructuredContentPackageArtifact {
  const routeIds = contract.payload.routes.map((route) => route.route_id);
  const passing = { seo_blueprint_passed: true, contract_passed: true };
  return sealIntelligenceArtifact({
    artifact_type: "structured_content_package",
    client_id: contract.client_id,
    build_id: contract.build_id,
    producer: { repo: "SEO-Bot", version: "1.0.0" },
    input_refs: [refForArtifact(contract)],
    payload: {
      schema: WEBSITE_INTELLIGENCE_SCHEMAS.structuredContentPackage,
      page_content_contract_ref: refForArtifact(contract),
      routes: routeIds.map((routeId) => ({
        route_id: routeId,
        path: routeId,
        metadata: { title: `Page ${routeId}`, description: `About ${routeId}` },
        sections: [{ section_id: "hero", heading: "Hero", blocks: [] }],
        faqs: [],
        internal_links: [],
        schema_content_inputs: {},
      })),
      validation: { ...passing, unsupported_claims: [], failed_requirements: [] },
      route_evidence: routeIds.map((routeId) => ({
        route_id: routeId,
        repair_attempts: 0,
        generation_calls: 1,
        validation_calls: 1,
        schema_errors: 0,
      })),
    },
  });
}

interface Recorded {
  blueprintRequests: number;
  packageRequests: StructuredContentRequest[];
}

function recordingPort(recorded: Recorded): SeoBuildIntelligencePort {
  return {
    async preflight() {
      throw new Error("unused");
    },
    async createCompetitiveLandscape() {
      throw new Error("unused");
    },
    async createSEOContentBlueprint() {
      recorded.blueprintRequests += 1;
      throw new Error("the blueprint must not be bought again on resume");
    },
    async createStructuredContent(request) {
      recorded.packageRequests.push(request);
      return packageFor(request.page_content_contract);
    },
  };
}

/** Persist the state of a run that died during (or failed at) the package request. */
function persistUpToContract(ctx: BuildContext) {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape, [makeSeoRoute("/", "/")]);
  const contract = contractFor(ctx, blueprint, seoBlueprint);
  ctx.competitiveLandscape = landscape;
  ctx.websiteBlueprint = blueprint;
  persistRedesignArtifact(ctx, "competitive-landscape", landscape);
  persistRedesignArtifact(ctx, "website-build-blueprint", blueprint);
  persistRedesignArtifact(ctx, "seo-content-blueprint", seoBlueprint);
  persistRedesignArtifact(ctx, "page-content-contract", contract);
  persistRedesignArtifact(ctx, "pcc-determinism", {
    digestRun1: "x",
    digestRun2: "x",
    sameSemanticInputSameDigest: true,
  });
  return { landscape, blueprint, seoBlueprint, contract };
}

void test("WB-1: resume with a persisted blueprint and contract requests only the content package", async () => {
  const ctx = ctxFor();
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  try {
    const persisted = persistUpToContract(ctx);
    const recorded: Recorded = { blueprintRequests: 0, packageRequests: [] };
    await new RedesignContentAuthorityStage(() => recordingPort(recorded)).run(ctx);

    assert.equal(recorded.blueprintRequests, 0, "zero new blueprint requests");
    assert.equal(recorded.packageRequests.length, 1, "exactly one package request");
    assert.equal(ctx.seoContentBlueprint?.artifact_id, persisted.seoBlueprint.artifact_id);
    assert.equal(
      recorded.packageRequests[0]?.page_content_contract.artifact_id,
      persisted.contract.artifact_id,
      "the package is requested for the persisted contract",
    );
    assert.equal(ctx.pageContentContract?.artifact_id, persisted.contract.artifact_id);
    assert.ok(ctx.structuredContentPackage, "the package was accepted");
    assert.equal(ctx.redesignCounters?.pageContentContractLlmCalls, 0);
  } finally {
    rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  }
});

void test("WB-1: a persisted blueprint with no contract is reused and the contract recompiled", async () => {
  const ctx = ctxFor();
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  try {
    const landscape = makeLandscape();
    const blueprint = makeWebsiteBlueprint(landscape);
    const seoBlueprint = makeSeoBlueprint(landscape, [makeSeoRoute("/", "/")]);
    ctx.competitiveLandscape = landscape;
    ctx.websiteBlueprint = blueprint;
    persistRedesignArtifact(ctx, "seo-content-blueprint", seoBlueprint);
    const recorded: Recorded = { blueprintRequests: 0, packageRequests: [] };
    await new RedesignContentAuthorityStage(() => recordingPort(recorded)).run(ctx);
    assert.equal(recorded.blueprintRequests, 0);
    assert.equal(recorded.packageRequests.length, 1);
    assert.deepEqual(
      ctx.pageContentContract?.input_refs.map((ref) => ref.artifact_id).sort(),
      [blueprint.artifact_id, seoBlueprint.artifact_id].sort(),
      "the recompiled contract binds the reused blueprint",
    );
  } finally {
    rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  }
});

void test("WB-1: a persisted blueprint for another market authority is refused, not reused", async () => {
  const ctx = ctxFor();
  rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  try {
    persistUpToContract(ctx);
    // This run now accepts a different landscape than the persisted blueprint cites.
    const other = makeLandscape({
      donorDomains: Array.from({ length: 10 }, (_, index) => `other-${index}.example.com`),
    });
    ctx.competitiveLandscape = other;
    ctx.websiteBlueprint = makeWebsiteBlueprint(other);
    const recorded: Recorded = { blueprintRequests: 0, packageRequests: [] };
    await assert.rejects(
      new RedesignContentAuthorityStage(() => recordingPort(recorded)).run(ctx),
      (error: unknown) =>
        error instanceof BuildError && error.code === "COMPETITIVE_LANDSCAPE_MISMATCH",
    );
    assert.equal(recorded.packageRequests.length, 0, "nothing is requested on a broken lineage");
  } finally {
    rmSync(clientAssetRoot(ctx), { recursive: true, force: true });
  }
});
