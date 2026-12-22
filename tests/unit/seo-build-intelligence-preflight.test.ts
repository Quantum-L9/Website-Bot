// L9_META: layer=test, role=seo_build_intelligence_preflight, status=active, version=1.0.0
//
// The readiness proof is a topology invariant: it must run as its own stage
// before the first PAID SEO-Bot call, and the stages that spend money must
// fail closed when its evidence is absent.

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
import {
  SeoBotPreflightError,
  type SeoBotPreflightResult,
  type SeoBuildIntelligencePort,
} from "../../src/intelligence/SeoBuildIntelligencePort.js";
import { type BuildContext, clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { persistRedesignArtifact } from "../../src/pipeline/evidence/RedesignIntelligenceArtifacts.js";
import { seoBotStageWillHydrate } from "../../src/pipeline/PaidStageAdmission.js";
import { CompetitiveIntelligenceStage } from "../../src/stages/CompetitiveIntelligenceStage.js";
import { RedesignContentAuthorityStage } from "../../src/stages/RedesignContentAuthorityStage.js";
import { SeoBuildIntelligencePreflightStage } from "../../src/stages/SeoBuildIntelligencePreflightStage.js";
import {
  BUILD_ID,
  CLIENT_ID,
  makeDonorEvidence,
  makeLandscape,
  makeSeoBlueprint,
  makeSeoRoute,
  makeWebsiteBlueprint,
} from "./redesign-fixtures.js";

function makePreflightSnapshot(): SeoBotPreflightResult {
  return {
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
  };
}

function makeCtx(overrides?: Partial<BuildContext>): BuildContext {
  return {
    buildId: "build-preflight",
    clientId: "client-preflight",
    dryRun: false,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    domainSpec: {
      client_id: "client-preflight",
      business_name: "Test Biz",
      vertical: "test_service",
      geography: { states: ["TN"], primary_state: "TN" },
      routes: [{ slug: "/", title: "Home", components: ["hero"] }],
      seo_contract: { site_url: "test.example.com", target_keywords: ["scrap metal"] },
      market_research: "requested",
    },
    stageResults: new Map(),
    ...overrides,
  } as unknown as BuildContext;
}

class PreflightOnlyPort implements SeoBuildIntelligencePort {
  calls: string[] = [];
  constructor(
    private readonly impl: () => Promise<SeoBotPreflightResult> = async () =>
      makePreflightSnapshot(),
  ) {}
  async preflight(): Promise<SeoBotPreflightResult> {
    this.calls.push("preflight");
    return this.impl();
  }
  async createCompetitiveLandscape(): Promise<never> {
    this.calls.push("createCompetitiveLandscape");
    throw new Error("createCompetitiveLandscape must not be reached in this test");
  }
  async createSEOContentBlueprint(): Promise<never> {
    this.calls.push("createSEOContentBlueprint");
    throw new Error("createSEOContentBlueprint must not be reached in this test");
  }
  async createStructuredContent(): Promise<never> {
    this.calls.push("createStructuredContent");
    throw new Error("createStructuredContent must not be reached in this test");
  }
}

void test("a successful preflight persists its readiness snapshot on the context", async () => {
  const ctx = makeCtx();
  const port = new PreflightOnlyPort();
  await new SeoBuildIntelligencePreflightStage(() => port).run(ctx);
  assert.deepEqual(port.calls, ["preflight"]);
  assert.equal(ctx.seoBuildIntelligencePreflight?.status, "ready");
  assert.equal(ctx.seoBuildIntelligencePreflight?.capabilities.competitive_landscape, true);
});

void test("COPY builds skip the preflight and record no evidence", async () => {
  const ctx = makeCtx({ buildIntent: "COPY" });
  const port = new PreflightOnlyPort();
  await new SeoBuildIntelligencePreflightStage(() => port).run(ctx);
  assert.deepEqual(port.calls, []);
  assert.equal(ctx.seoBuildIntelligencePreflight, undefined);
});

void test("plan mode fails closed on REDESIGN_IMPROVE before any SEO-Bot contact", async () => {
  const ctx = makeCtx({ dryRun: true });
  const port = new PreflightOnlyPort();
  await assert.rejects(
    () => new SeoBuildIntelligencePreflightStage(() => port).run(ctx),
    (error: unknown) =>
      error instanceof BuildError && error.code === "PLAN_MODE_UNSUPPORTED_FOR_REDESIGN",
  );
  assert.deepEqual(port.calls, [], "plan mode must not touch SEO-Bot");
});

for (const code of [
  "SEO_BOT_UNREACHABLE",
  "SEO_BOT_AUTH_FAILED",
  "SEO_BOT_CAPABILITY_MISMATCH",
] as const) {
  void test(`preflight failure ${code} fails the build closed with that code`, async () => {
    const ctx = makeCtx();
    const port = new PreflightOnlyPort(async () => {
      throw new SeoBotPreflightError(code, `simulated ${code}`);
    });
    const stage = new SeoBuildIntelligencePreflightStage(() => port);
    await assert.rejects(
      () => stage.run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === code,
    );
    assert.equal(ctx.seoBuildIntelligencePreflight, undefined);
  });
}

void test("competitive intelligence never makes a paid call without preflight evidence", async () => {
  const previousUrl = process.env.SEO_BOT_URL;
  const previousKey = process.env.SEO_BOT_API_KEY;
  // Credentials present: the ONLY thing missing is the preflight proof, so a
  // pass here would mean the bypass is real, not an env-var accident.
  process.env.SEO_BOT_URL = "https://seo-bot.example.com";
  process.env.SEO_BOT_API_KEY = "test-key";
  try {
    const ctx = makeCtx();
    const port = new PreflightOnlyPort();
    const stage = new CompetitiveIntelligenceStage(() => port);
    await assert.rejects(
      () => stage.run(ctx),
      (error: unknown) =>
        error instanceof BuildError && error.code === "REDESIGN_PIPELINE_INCOMPLETE",
    );
    assert.deepEqual(port.calls, [], "no SEO-Bot call may be made without preflight evidence");
  } finally {
    if (previousUrl === undefined) delete process.env.SEO_BOT_URL;
    else process.env.SEO_BOT_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SEO_BOT_API_KEY;
    else process.env.SEO_BOT_API_KEY = previousKey;
  }
});

void test("B-06: competitive intelligence reuses the preflight snapshot instead of probing SEO-Bot again", async () => {
  const previousUrl = process.env.SEO_BOT_URL;
  const previousKey = process.env.SEO_BOT_API_KEY;
  process.env.SEO_BOT_URL = "https://seo-bot.example.com";
  process.env.SEO_BOT_API_KEY = "test-key";
  try {
    const ctx = makeCtx({ seoBuildIntelligencePreflight: makePreflightSnapshot() });
    const port = new PreflightOnlyPort();
    // The landscape request is the first thing the port is asked for; it
    // throws here, which is as far as this test needs the stage to go.
    await assert.rejects(() => new CompetitiveIntelligenceStage(() => port).run(ctx));
    assert.deepEqual(port.calls, ["createCompetitiveLandscape"], "no second preflight");
  } finally {
    if (previousUrl === undefined) delete process.env.SEO_BOT_URL;
    else process.env.SEO_BOT_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SEO_BOT_API_KEY;
    else process.env.SEO_BOT_API_KEY = previousKey;
  }
});

// ---- WB-1: SEO-Bot offline must not block a resume that buys nothing ------

/** A redesign build of the shared fixtures' identity, started as a resume. */
function resumedCtx(overrides?: Partial<BuildContext>): BuildContext {
  return {
    buildId: BUILD_ID,
    clientId: CLIENT_ID,
    dryRun: false,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    resume: true,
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
    ...overrides,
  } as unknown as BuildContext;
}

/** SEO-Bot's answer: a passing package with one section per contract route. */
function packageFor(contract: PageContentContractArtifact): StructuredContentPackageArtifact {
  const routeIds = contract.payload.routes.map((route) => route.route_id);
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
      validation: {
        seo_blueprint_passed: true,
        contract_passed: true,
        unsupported_claims: [],
        failed_requirements: [],
      },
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

/**
 * Persist what the first run of this build bought. The competitive leg is
 * persisted as that stage persists it; the content leg is produced by the
 * real content-authority stage, so the chain on disk is one it accepted.
 */
async function persistFirstRun(options: { contentLeg: boolean }): Promise<void> {
  const first = resumedCtx({
    resume: false,
    seoBuildIntelligencePreflight: makePreflightSnapshot(),
  });
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  first.competitiveLandscape = landscape;
  first.websiteBlueprint = blueprint;
  persistRedesignArtifact(first, "competitive-landscape", landscape);
  persistRedesignArtifact(
    first,
    "accepted-donors",
    landscape.payload.selected_donors.slice(0, 3).map((donor) => makeDonorEvidence(donor.domain)),
  );
  persistRedesignArtifact(first, "website-build-blueprint", blueprint);
  if (!options.contentLeg) return;
  const seoBlueprint = makeSeoBlueprint(landscape, [makeSeoRoute("/", "/")]);
  await new RedesignContentAuthorityStage(() => ({
    preflight: async () => makePreflightSnapshot(),
    createCompetitiveLandscape: async () => {
      throw new Error("unused");
    },
    createSEOContentBlueprint: async () => seoBlueprint,
    createStructuredContent: async (request) => packageFor(request.page_content_contract),
  })).run(first);
}

/** Run `body` with SEO-Bot unconfigured, on a clean artifact root. */
async function withSeoBotOffline(body: () => Promise<void>): Promise<void> {
  const previousUrl = process.env.SEO_BOT_URL;
  const previousKey = process.env.SEO_BOT_API_KEY;
  const root = clientAssetRoot({ clientId: CLIENT_ID, buildId: BUILD_ID });
  rmSync(root, { recursive: true, force: true });
  try {
    await body();
  } finally {
    rmSync(root, { recursive: true, force: true });
    if (previousUrl === undefined) delete process.env.SEO_BOT_URL;
    else process.env.SEO_BOT_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SEO_BOT_API_KEY;
    else process.env.SEO_BOT_API_KEY = previousKey;
  }
}

void test("WB-1: a resume with the full persisted chain makes zero SEO-Bot requests and needs no SEO-Bot configuration", async () => {
  await withSeoBotOffline(async () => {
    await persistFirstRun({ contentLeg: true });
    delete process.env.SEO_BOT_URL;
    delete process.env.SEO_BOT_API_KEY;

    const ctx = resumedCtx();
    const port = new PreflightOnlyPort(async () => {
      throw new SeoBotPreflightError("SEO_BOT_UNREACHABLE", "SEO-Bot is offline");
    });
    // The default port factory would throw SEO_BOT_UNREACHABLE without a URL;
    // it must not even be constructed.
    await new SeoBuildIntelligencePreflightStage().run(ctx);
    await new SeoBuildIntelligencePreflightStage(() => port).run(ctx);
    assert.equal(ctx.seoBuildIntelligencePreflight, undefined, "no readiness evidence is invented");

    await new CompetitiveIntelligenceStage(() => port).run(ctx);
    await new RedesignContentAuthorityStage(() => port).run(ctx);
    assert.deepEqual(port.calls, [], "the resume asked SEO-Bot for nothing");
    assert.ok(ctx.competitiveLandscape && ctx.websiteBlueprint && ctx.acceptedDonors);
    assert.ok(ctx.seoContentBlueprint && ctx.pageContentContract && ctx.structuredContentPackage);
  });
});

void test("WB-1: the same resume after a refused earlier checkpoint still makes zero SEO-Bot requests", async () => {
  await withSeoBotOffline(async () => {
    await persistFirstRun({ contentLeg: true });
    delete process.env.SEO_BOT_URL;
    delete process.env.SEO_BOT_API_KEY;

    // What the runner leaves behind once an earlier stage's checkpoint is
    // refused: checkpoint reuse is over, the run is still a resume.
    const ctx = resumedCtx({ resume: false, resumeIntent: true });
    const port = new PreflightOnlyPort();
    assert.equal(seoBotStageWillHydrate(ctx, "competitive-intelligence"), true);
    assert.equal(seoBotStageWillHydrate(ctx, "redesign-content-authority"), true);
    await new SeoBuildIntelligencePreflightStage(() => port).run(ctx);
    await new CompetitiveIntelligenceStage(() => port).run(ctx);
    await new RedesignContentAuthorityStage(() => port).run(ctx);
    assert.deepEqual(port.calls, []);
  });
});

void test("WB-1: a resumed golden run is preflighted: its runtime evidence records the snapshot", async () => {
  await withSeoBotOffline(async () => {
    await persistFirstRun({ contentLeg: true });
    const ctx = resumedCtx({
      goldenRun: { casePath: "case", oraclePath: "oracle", identityManifestPath: "identity" },
    } as Partial<BuildContext>);
    const port = new PreflightOnlyPort();
    await new SeoBuildIntelligencePreflightStage(() => port).run(ctx);
    assert.deepEqual(port.calls, ["preflight"]);
    assert.ok(ctx.seoBuildIntelligencePreflight, "the snapshot the golden evidence needs exists");
  });
});

void test("WB-1: a resume missing the content leg still fails closed at preflight with the typed code", async () => {
  await withSeoBotOffline(async () => {
    await persistFirstRun({ contentLeg: false });
    for (const code of ["SEO_BOT_UNREACHABLE", "SEO_BOT_AUTH_FAILED"] as const) {
      const ctx = resumedCtx();
      const port = new PreflightOnlyPort(async () => {
        throw new SeoBotPreflightError(code, `simulated ${code}`);
      });
      await assert.rejects(
        () => new SeoBuildIntelligencePreflightStage(() => port).run(ctx),
        (error: unknown) => error instanceof BuildError && error.code === code,
      );
      assert.deepEqual(port.calls, ["preflight"], "the leg that must be bought is preflighted");
      assert.equal(ctx.seoBuildIntelligencePreflight, undefined);
    }

    // Unconfigured SEO-Bot is the same typed failure through the default port.
    delete process.env.SEO_BOT_URL;
    delete process.env.SEO_BOT_API_KEY;
    await assert.rejects(
      () => new SeoBuildIntelligencePreflightStage().run(resumedCtx()),
      (error: unknown) => error instanceof BuildError && error.code === "SEO_BOT_UNREACHABLE",
    );
  });
});

void test("WB-1: a resume with nothing persisted, or a run that is not a resume, is preflighted as before", async () => {
  await withSeoBotOffline(async () => {
    const nothing = new PreflightOnlyPort();
    await new SeoBuildIntelligencePreflightStage(() => nothing).run(resumedCtx());
    assert.deepEqual(nothing.calls, ["preflight"]);

    await persistFirstRun({ contentLeg: true });
    const fresh = new PreflightOnlyPort();
    await new SeoBuildIntelligencePreflightStage(() => fresh).run(resumedCtx({ resume: false }));
    assert.deepEqual(fresh.calls, ["preflight"], "a non-resume run never reuses the chain");

    // The runner revoked the intent (a completed stage is bound to another spec).
    const revoked = new PreflightOnlyPort();
    await new SeoBuildIntelligencePreflightStage(() => revoked).run(
      resumedCtx({ resume: false, resumeIntent: false }),
    );
    assert.deepEqual(revoked.calls, ["preflight"]);
  });
});

void test("WB-1: a paid stage that must buy fails closed without preflight evidence, after its reuse branch", async () => {
  await withSeoBotOffline(async () => {
    await persistFirstRun({ contentLeg: false });
    process.env.SEO_BOT_URL = "https://seo-bot.example.com";
    process.env.SEO_BOT_API_KEY = "test-key";

    // The competitive leg is persisted: it hydrates and needs no evidence.
    const ctx = resumedCtx();
    const port = new PreflightOnlyPort();
    await new CompetitiveIntelligenceStage(() => port).run(ctx);
    assert.ok(ctx.websiteBlueprint);
    // The content leg is not: buying it without the readiness proof is refused.
    await assert.rejects(
      () => new RedesignContentAuthorityStage(() => port).run(ctx),
      (error: unknown) =>
        error instanceof BuildError && error.code === "REDESIGN_PIPELINE_INCOMPLETE",
    );
    assert.deepEqual(port.calls, []);
  });
});

void test("WB-1: a tampered persisted artifact is never treated as a reusable chain", async () => {
  await withSeoBotOffline(async () => {
    await persistFirstRun({ contentLeg: true });
    const ctx = resumedCtx();
    // Re-persist a landscape the persisted blueprints do not cite: lineage breaks.
    persistRedesignArtifact(
      ctx,
      "competitive-landscape",
      makeLandscape({
        donorDomains: Array.from({ length: 10 }, (_, index) => `other-${index}.example.com`),
      }),
    );
    assert.equal(seoBotStageWillHydrate(ctx, "redesign-content-authority"), false);
    const port = new PreflightOnlyPort();
    await new SeoBuildIntelligencePreflightStage(() => port).run(ctx);
    assert.deepEqual(port.calls, ["preflight"], "a broken chain is preflighted, not trusted");
    await assert.rejects(
      () => new CompetitiveIntelligenceStage(() => port).run(ctx),
      (error: unknown) => error instanceof BuildError && error.code === "REDESIGN_ARTIFACT_INVALID",
    );
    assert.deepEqual(port.calls, ["preflight"], "nothing is bought over a broken lineage");
  });
});
