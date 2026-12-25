// L9_META: layer=source, role=tracked_file, status=active, version=1.0.0
//
// Campaign 7 test matrices D/E/F/G: SEOContentBlueprint lineage accept +
// reject, deterministic PCC (zero LLM, repeat-identical digests), SCP
// lineage accept + reject, projection verbatim, deterministic schema
// serialization, and the legacy-authority bypass tripwires.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import test from "node:test";
import {
  refForArtifact,
  type SEOContentBlueprintArtifact,
  type StructuredContentPackageArtifact,
  type StructuredContentPackageV1,
  sealIntelligenceArtifact,
  WEBSITE_INTELLIGENCE_SCHEMAS,
} from "@quantum-l9/bot-interop";
import {
  compilePageContentContract,
  linkPlacementsByRoute,
} from "../../src/intelligence/compile-page-content-contract.js";
import type {
  SEOContentBlueprintRequest,
  SeoBotPreflightResult,
  SeoBuildIntelligencePort,
  StructuredContentRequest,
} from "../../src/intelligence/SeoBuildIntelligencePort.js";
import { verifiedBusinessFactsFromSpec } from "../../src/intelligence/verified-business-facts.js";
import { assignContentSlots } from "../../src/intelligence/WebsiteBuildBlueprintCompiler.js";
import { type BuildContext, clientAssetRoot } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { ContentGenerationStage } from "../../src/stages/ContentGenerationStage.js";
import { RedesignContentAuthorityStage } from "../../src/stages/RedesignContentAuthorityStage.js";
import { RedesignSchemaSerializerStage } from "../../src/stages/RedesignSchemaSerializerStage.js";
import { SchemaGeneratorStage } from "../../src/stages/SchemaGeneratorStage.js";
import {
  joinRedesignRoutes,
  StructuredContentProjectionStage,
} from "../../src/stages/StructuredContentProjectionStage.js";
import {
  BUILD_ID,
  CLIENT_ID,
  makeLandscape,
  makeSeoBlueprint,
  makeSeoRoute,
  makeWebsiteBlueprint,
} from "./redesign-fixtures.js";

function makeScpPayload(
  contractRef: ReturnType<typeof refForArtifact>,
  overrides?: Partial<StructuredContentPackageV1>,
): StructuredContentPackageV1 {
  return {
    schema: WEBSITE_INTELLIGENCE_SCHEMAS.structuredContentPackage,
    page_content_contract_ref: contractRef,
    routes: [
      {
        route_id: "/",
        path: "/",
        metadata: { title: "Test Biz | Test Service", description: "Reliable local service." },
        sections: [
          {
            section_id: "hero",
            heading: "Reliable Test Service",
            blocks: [{ kind: "paragraph", text: "We show up on time, every time." }],
            cta: { label: "Request a quote", action: "request_quote" },
          },
          {
            section_id: "overview",
            heading: "What we do",
            blocks: [{ kind: "bullets", items: ["Inspections", "Repairs"] }],
          },
        ],
        faqs: [{ question: "Are you local?", answer: "Yes, based in Tennessee." }],
        internal_links: [],
        schema_content_inputs: { faq: true, local_business: true },
      },
    ],
    validation: {
      seo_blueprint_passed: true,
      contract_passed: true,
      unsupported_claims: [],
      failed_requirements: [],
    },
    route_evidence: [],
    ...overrides,
  };
}

class FakePort implements SeoBuildIntelligencePort {
  constructor(
    private readonly seoBlueprint: SEOContentBlueprintArtifact,
    private readonly scpMutator?: (
      payload: StructuredContentPackageV1,
    ) => StructuredContentPackageV1,
    private readonly preflightImpl?: () => Promise<SeoBotPreflightResult>,
  ) {}
  async createCompetitiveLandscape(): Promise<never> {
    throw new Error("not used in this test");
  }
  async preflight(): Promise<SeoBotPreflightResult> {
    if (this.preflightImpl) return this.preflightImpl();
    return makePreflightSnapshot();
  }
  async createSEOContentBlueprint(
    _request: SEOContentBlueprintRequest,
  ): Promise<SEOContentBlueprintArtifact> {
    return this.seoBlueprint;
  }
  async createStructuredContent(
    request: StructuredContentRequest,
  ): Promise<StructuredContentPackageArtifact> {
    const payload = makeScpPayload(refForArtifact(request.page_content_contract));
    return sealIntelligenceArtifact({
      artifact_type: "structured_content_package",
      client_id: CLIENT_ID,
      build_id: BUILD_ID,
      producer: { repo: "SEO-Bot", version: "1.0.0" },
      produced_at: "2026-08-17T00:00:00.000Z",
      input_refs: [refForArtifact(request.page_content_contract)],
      payload: this.scpMutator ? this.scpMutator(payload) : payload,
    });
  }
}

function makeCtx(overrides?: Partial<BuildContext>): BuildContext {
  return {
    buildId: BUILD_ID,
    clientId: CLIENT_ID,
    dryRun: false,
    mode: "local-proof",
    buildIntent: "REDESIGN_IMPROVE",
    domainSpec: {
      client_id: CLIENT_ID,
      business_name: "Test Biz",
      vertical: "test_service",
      geography: { states: ["TN"], primary_state: "TN" },
      design: { status: "resolved" },
      routes: [{ slug: "/", title: "Home", components: ["hero", "services-overview"] }],
      seo_contract: { site_url: "test.example.com", phone: "+1-555-0100" },
    },
    llm: {
      async generateContent() {
        throw new Error("llm must not be called");
      },
      async generateSchema() {
        throw new Error("llm must not be called");
      },
      async strategize() {
        throw new Error("llm must not be called");
      },
    },
    generatedContent: new Map<string, string>(),
    generatedSchemas: new Map<string, object>(),
    stageResults: new Map(),
    qualityEvidence: { seoBaseline: "pending", visualQa: "pending" },
    seoBuildIntelligencePreflight: makePreflightSnapshot(),
    ...overrides,
  } as unknown as BuildContext;
}

// ---- Matrix D: SEOContentBlueprint lineage -------------------------------

void test("matching lineage accepts the SEOContentBlueprint and seals a PCC + SCP", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  const stage = new RedesignContentAuthorityStage(() => new FakePort(seoBlueprint));
  await stage.run(ctx);
  assert.equal(ctx.seoContentBlueprint?.artifact_id, seoBlueprint.artifact_id);
  assert.ok(ctx.pageContentContract);
  assert.ok(ctx.structuredContentPackage);
  assert.equal(ctx.redesignCounters?.pageContentContractLlmCalls, 0);
});

void test("the SEO request and the contract receive the same resolved guardrails", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape, {
    content_guardrails: { forbidden_claims: ["guaranteed_roi", "No Hidden Fees"] },
  });
  const seoBlueprint = makeSeoBlueprint(landscape);
  const ctx = makeCtx({
    websiteBlueprint: blueprint,
    competitiveLandscape: landscape,
    domainSpec: {
      ...makeCtx().domainSpec,
      content_guardrails: { forbidden_claims: ["guaranteed_roi"] },
    },
  });
  const recording = new RecordingPort(new FakePort(seoBlueprint));
  await new RedesignContentAuthorityStage(() => recording).run(ctx);
  assert.deepEqual(recording.requests[0]?.seo_config?.forbidden_claims, [
    "guaranteed roi",
    "No Hidden Fees",
  ]);
  assert.deepEqual(ctx.pageContentContract?.payload.routes[0]?.forbidden_claims, [
    "guaranteed roi",
    "No Hidden Fees",
  ]);
});

void test("a SEOContentBlueprint from a different landscape is rejected (COMPETITIVE_LANDSCAPE_MISMATCH)", async () => {
  const landscape = makeLandscape();
  const otherLandscape = makeLandscape({ donorDomains: ["other-0.example.com"] });
  const blueprint = makeWebsiteBlueprint(landscape);
  const foreignSeoBlueprint = makeSeoBlueprint(otherLandscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  const stage = new RedesignContentAuthorityStage(() => new FakePort(foreignSeoBlueprint));
  await assert.rejects(
    () => stage.run(ctx),
    (error: unknown) =>
      error instanceof BuildError && error.code === "COMPETITIVE_LANDSCAPE_MISMATCH",
  );
});

void test("a tampered SEOContentBlueprint fails integrity (SEO_CONTENT_BLUEPRINT_INVALID)", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const tampered = structuredClone(seoBlueprint);
  tampered.payload.routes[0].targets.primary_query = "tampered query";
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  const stage = new RedesignContentAuthorityStage(() => new FakePort(tampered));
  await assert.rejects(
    () => stage.run(ctx),
    (error: unknown) =>
      error instanceof BuildError && error.code === "SEO_CONTENT_BLUEPRINT_INVALID",
  );
});

void test("a SEOContentBlueprint with a different route set is rejected (ROUTE_SET_MISMATCH)", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape, [
    makeSeoRoute("/", "/"),
    makeSeoRoute("/extra", "/extra"),
  ]);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  const stage = new RedesignContentAuthorityStage(() => new FakePort(seoBlueprint));
  await assert.rejects(
    () => stage.run(ctx),
    (error: unknown) => error instanceof BuildError && error.code === "ROUTE_SET_MISMATCH",
  );
});

// ---- Matrix E: deterministic PCC ------------------------------------------

void test("PCC compilation is deterministic: identical inputs produce identical digests", () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const facts = verifiedBusinessFactsFromSpec({
    client_id: CLIENT_ID,
    business_name: "Test Biz",
    vertical: "test_service",
    geography: { states: ["TN"], primary_state: "TN" },
    design: { status: "resolved" },
    routes: [],
    seo_contract: { site_url: "test.example.com" },
  });
  const seal = () =>
    sealIntelligenceArtifact({
      artifact_type: "page_content_contract",
      client_id: CLIENT_ID,
      build_id: BUILD_ID,
      producer: { repo: "Website-Bot", version: "1.0.0" },
      produced_at: "2026-08-17T00:00:00.000Z",
      input_refs: [refForArtifact(blueprint), refForArtifact(seoBlueprint)],
      payload: compilePageContentContract({
        websiteBlueprint: blueprint,
        seoBlueprint,
        businessFacts: facts,
        compilerVersion: "1.0.0",
      }),
    });
  const first = seal();
  const second = seal();
  assert.equal(first.integrity.payload_digest, second.integrity.payload_digest);
  assert.equal(first.artifact_id, second.artifact_id);
});

// ---- Matrix F: SCP lineage -------------------------------------------------

void test("an SCP referencing a different PCC is rejected (STRUCTURED_CONTENT_LINEAGE_MISMATCH)", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  const stage = new RedesignContentAuthorityStage(
    () =>
      new FakePort(seoBlueprint, (payload) => ({
        ...payload,
        page_content_contract_ref: {
          artifact_type: "page_content_contract",
          artifact_id: `page_content_contract:${"9".repeat(64)}`,
          payload_digest: "9".repeat(64),
        },
      })),
  );
  await assert.rejects(
    () => stage.run(ctx),
    (error: unknown) =>
      error instanceof BuildError && error.code === "STRUCTURED_CONTENT_LINEAGE_MISMATCH",
  );
});

void test("an SCP that failed its own validation is rejected", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  const stage = new RedesignContentAuthorityStage(
    () =>
      new FakePort(seoBlueprint, (payload) => ({
        ...payload,
        validation: { ...payload.validation, unsupported_claims: ["fabricated award"] },
      })),
  );
  await assert.rejects(
    () => stage.run(ctx),
    (error: unknown) => error instanceof BuildError && error.code === "VALIDATION_FAILED",
  );
});

// ---- Matrix G: projection + bypass + deterministic schemas ----------------

async function runFullChain(): Promise<BuildContext> {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  await new RedesignContentAuthorityStage(() => new FakePort(seoBlueprint)).run(ctx);
  await new StructuredContentProjectionStage().run(ctx);
  await new RedesignSchemaSerializerStage().run(ctx);
  return ctx;
}

void test("an SCP whose links are not the ones its contract asks for is rejected", async () => {
  const landscape = makeLandscape();
  const ctx = makeCtx({
    websiteBlueprint: makeWebsiteBlueprint(landscape),
    competitiveLandscape: landscape,
  });
  const stage = new RedesignContentAuthorityStage(
    () =>
      new FakePort(makeSeoBlueprint(landscape), (payload) => ({
        ...payload,
        routes: payload.routes.map((route) => ({
          ...route,
          internal_links: [{ target_route_id: "/gone", anchor_text: "A page of no site" }],
        })),
      })),
  );
  await assert.rejects(
    () => stage.run(ctx),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "VALIDATION_FAILED" &&
      /UNKNOWN_TARGET \/ -> \/gone/.test(error.message),
  );
});

void test("SCP prose is projected verbatim; no legacy generation, zero LLM schema calls", async () => {
  const ctx = await runFullChain();
  const hero = ctx.generatedContent.get("/:hero");
  assert.ok(hero);
  assert.match(hero, /Reliable Test Service/);
  assert.match(hero, /We show up on time, every time\./);
  assert.match(hero, /Request a quote/);
  // WB-GLUE-01: projections are keyed by stable section identity, never by
  // the spec component that happened to share the section's array index.
  assert.equal(ctx.generatedContent.get("/:services-overview"), undefined);
  const overview = ctx.generatedContent.get("/:overview");
  assert.ok(overview);
  assert.match(overview, /- Inspections/);
  assert.equal(ctx.redesignCounters?.legacyContentGenerationCalls, 0);
  assert.equal(ctx.redesignCounters?.redesignSchemaLlmCalls, 0);
  assert.equal(ctx.redesignCounters?.pageContentContractLlmCalls, 0);
});

void test("deterministic schema serialization: repeat runs produce identical JSON-LD", async () => {
  const first = await runFullChain();
  const second = await runFullChain();
  assert.deepEqual(
    Object.fromEntries(first.generatedSchemas),
    Object.fromEntries(second.generatedSchemas),
  );
  // The fixture route plans no FAQ-component section, so its FAQs are never
  // rendered and FAQPage must not describe them (Campaign 8 WB-2a). FAQPage
  // emission for a route with an FAQ section is covered in
  // tests/unit/wb2a-slot-assignment.test.ts.
  assert.equal(first.generatedSchemas.get("FAQPage"), undefined);
  assert.equal(
    [...first.generatedSchemas.keys()].some((key) => key.startsWith("FAQPage:")),
    false,
  );
  assert.ok(first.generatedSchemas.size > 0);
});

void test("absent phone serializes schemas without empty telephone values (quantumaipartners_com live run)", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  ctx.domainSpec = {
    ...ctx.domainSpec,
    seo_contract: { site_url: "test.example.com" },
  };
  await new RedesignContentAuthorityStage(() => new FakePort(seoBlueprint)).run(ctx);
  await new StructuredContentProjectionStage().run(ctx);
  await new RedesignSchemaSerializerStage().run(ctx);

  const organization = ctx.generatedSchemas.get("Organization");
  assert.ok(organization);
  assert.equal("telephone" in organization, false);
  // This spec declares states, not an office, so there is no LocalBusiness to state one either.
  assert.deepEqual(
    [...ctx.generatedSchemas.keys()].filter((key) => key.startsWith("WebPage:")),
    [],
  );
});

void test("legacy ContentGenerationStage trips LEGACY_CONTENT_AUTHORITY_USED under REDESIGN_IMPROVE", async () => {
  const ctx = makeCtx({
    redesignCounters: {
      pageContentContractLlmCalls: 0,
      legacyContentGenerationCalls: 0,
      redesignSchemaLlmCalls: 0,
    },
  });
  await assert.rejects(
    () => new ContentGenerationStage().run(ctx),
    (error: unknown) =>
      error instanceof BuildError && error.code === "LEGACY_CONTENT_AUTHORITY_USED",
  );
  assert.equal(ctx.redesignCounters?.legacyContentGenerationCalls, 1);
});

void test("legacy SchemaGeneratorStage trips FORBIDDEN_LLM_OPERATION under REDESIGN_IMPROVE", async () => {
  const ctx = makeCtx();
  await assert.rejects(
    () => new SchemaGeneratorStage().run(ctx),
    (error: unknown) => error instanceof BuildError && error.code === "FORBIDDEN_LLM_OPERATION",
  );
});

// WBV2-022 as corrected (Campaign 8 WB-2a, RC3): every canonical slot is
// accounted for exactly once, on the section that presents it, at route
// level (metadata) or as reported-unassigned; none is appended to the hero.
void test("assignContentSlots accounts for every canonical slot from an empty LLM section list", () => {
  const { sections, report } = assignContentSlots(
    [],
    ["hero", "services-overview", "faq", "contact-form"],
  );
  const onSections = new Set(sections.flatMap((section) => section.content_slots));
  const reported = [...report.route_slots, ...report.unassigned_slots];
  assert.ok(
    reported.every((slot) => !onSections.has(slot)),
    "reported slots are not also on a section",
  );
  assert.deepEqual(
    [...new Set([...onSections, ...reported])].sort(),
    [
      "primary_offer",
      "service_overview",
      "differentiation",
      "trust",
      "process",
      "project_proof",
      "local_relevance",
      "objection_handling",
      "faq",
      "conversion",
      "metadata",
    ].sort(),
  );
  assert.deepEqual(sections[0]?.content_slots, ["primary_offer"]);
  assert.deepEqual(report.route_slots, ["metadata"]);
  const again = assignContentSlots([], ["hero", "services-overview", "faq", "contact-form"]);
  assert.deepEqual({ sections, report }, again);
});

void test("assignContentSlots pads sections to spec-component parity (golden run #51)", () => {
  const sparse = [
    {
      section_id: "everything",
      component_class: "prose",
      objective: "all content",
      content_slots: [],
      pattern_refs: [],
      proof_requirements: [],
    },
  ];
  const { sections: covered } = assignContentSlots(sparse, [
    "hero",
    "service-detail",
    "trust-bar",
    "contact-form",
  ]);
  // The projection stage maps spec component i onto generated section i —
  // one LLM section against four frozen components must pad to four.
  assert.equal(covered.length, 4);
  assert.equal(covered[3]?.section_id, "spec-component-4");
  assert.ok((covered[3]?.content_slots ?? []).includes("conversion"));
});

void test("projection fails closed when the SCP is missing a spec route", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  await new RedesignContentAuthorityStage(() => new FakePort(seoBlueprint)).run(ctx);
  ctx.domainSpec.routes.push({ slug: "/missing", title: "Missing", components: ["hero"] });
  await assert.rejects(
    () => new StructuredContentProjectionStage().run(ctx),
    (error: unknown) => error instanceof BuildError && error.code === "ROUTE_SET_MISMATCH",
  );
});

/* ── Authenticated REDESIGN preflight: ordering + failure-code mapping ──────── */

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

class RecordingPort implements SeoBuildIntelligencePort {
  calls: string[] = [];
  requests: SEOContentBlueprintRequest[] = [];
  constructor(private readonly inner: FakePort) {}
  async createCompetitiveLandscape(): Promise<never> {
    throw new Error("not used in this test");
  }
  async createSEOContentBlueprint(
    request: SEOContentBlueprintRequest,
  ): Promise<import("@quantum-l9/bot-interop").SEOContentBlueprintArtifact> {
    this.calls.push("createSEOContentBlueprint");
    this.requests.push(request);
    return this.inner.createSEOContentBlueprint(request);
  }
  async createStructuredContent(
    request: StructuredContentRequest,
  ): Promise<import("@quantum-l9/bot-interop").StructuredContentPackageArtifact> {
    this.calls.push("createStructuredContent");
    return this.inner.createStructuredContent(request);
  }
  async preflight(): Promise<SeoBotPreflightResult> {
    this.calls.push("preflight");
    return makePreflightSnapshot();
  }
}

// Preflight EXECUTION (probe + SEO_BOT_* failure-code mapping) belongs to the
// seo-build-intelligence-preflight stage and is covered by its own suite; this
// stage only consumes the resulting evidence.
void test("this stage consumes preflight evidence instead of re-probing SEO-Bot", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  const recording = new RecordingPort(new FakePort(makeSeoBlueprint(landscape)));
  const stage = new RedesignContentAuthorityStage(() => recording);
  await stage.run(ctx);
  assert.ok(
    !recording.calls.includes("preflight"),
    `preflight must not be repeated here, got ${recording.calls.join(", ")}`,
  );
  assert.ok(recording.calls.includes("createSEOContentBlueprint"));
});

void test("missing preflight evidence fails closed before any SEO-Bot call", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const ctx = makeCtx({
    websiteBlueprint: blueprint,
    competitiveLandscape: landscape,
    seoBuildIntelligencePreflight: undefined,
  });
  const recording = new RecordingPort(new FakePort(makeSeoBlueprint(landscape)));
  const stage = new RedesignContentAuthorityStage(() => recording);
  await assert.rejects(
    () => stage.run(ctx),
    (error: unknown) =>
      error instanceof BuildError && error.code === "REDESIGN_PIPELINE_INCOMPLETE",
  );
  assert.deepEqual(recording.calls, []);
});

// ---- WB-GLUE-01: identity-safe projection ---------------------------------

async function acceptedChain(): Promise<BuildContext> {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const seoBlueprint = makeSeoBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  await new RedesignContentAuthorityStage(() => new FakePort(seoBlueprint)).run(ctx);
  return ctx;
}

function scpSections(ctx: BuildContext) {
  const route = ctx.structuredContentPackage?.payload.routes[0];
  assert.ok(route);
  return route;
}

void test("shuffling the content package's section array cannot move copy between sections", async () => {
  const inOrder = await acceptedChain();
  await new StructuredContentProjectionStage().run(inOrder);
  const shuffled = await acceptedChain();
  scpSections(shuffled).sections.reverse();
  await new StructuredContentProjectionStage().run(shuffled);
  assert.deepEqual(
    Object.fromEntries(shuffled.generatedContent),
    Object.fromEntries(inOrder.generatedContent),
  );
  assert.match(shuffled.generatedContent.get("/:hero") ?? "", /Reliable Test Service/);
  assert.match(shuffled.generatedContent.get("/:overview") ?? "", /- Inspections/);
  // The join keeps blueprint order whatever the package order.
  const [route] = joinRedesignRoutes(shuffled);
  assert.deepEqual(
    route.sections.map((section) => section.sectionId),
    ["hero", "overview"],
  );
});

for (const [label, mutate, pattern] of [
  [
    "a missing section_id",
    (sections: StructuredContentPackageV1["routes"][number]["sections"]) => sections.slice(0, 1),
    /missing section "overview"/,
  ],
  [
    "a duplicated section_id",
    (sections: StructuredContentPackageV1["routes"][number]["sections"]) => [
      ...sections,
      { ...sections[0] },
    ],
    /duplicate section_id "hero"/,
  ],
  [
    "an unexpected section_id",
    (sections: StructuredContentPackageV1["routes"][number]["sections"]) => [
      ...sections,
      { section_id: "rogue", blocks: [{ kind: "paragraph" as const, text: "Unplanned." }] },
    ],
    /unexpected section "rogue"/,
  ],
] as const) {
  void test(`${label} in the content package is a deterministic contract error`, async () => {
    const ctx = await acceptedChain();
    const route = scpSections(ctx);
    route.sections = mutate(route.sections) as typeof route.sections;
    await assert.rejects(
      () => new StructuredContentProjectionStage().run(ctx),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "VALIDATION_FAILED" &&
        /^section-identity: /.test(error.message) &&
        pattern.test(error.message),
    );
  });
}

void test("blueprint and page content contract section identities must agree", async () => {
  const ctx = await acceptedChain();
  const contractRoute = ctx.pageContentContract?.payload.routes[0];
  assert.ok(contractRoute);
  contractRoute.sections[1] = { ...contractRoute.sections[1], section_id: "renamed" };
  await assert.rejects(
    () => new StructuredContentProjectionStage().run(ctx),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "VALIDATION_FAILED" &&
      /PageContentContract route "\/" is missing section "overview"/.test(error.message),
  );
});

void test("projection without the accepted blueprint fails typed instead of falling back to positions", async () => {
  const ctx = await acceptedChain();
  ctx.websiteBlueprint = undefined;
  await assert.rejects(
    () => new StructuredContentProjectionStage().run(ctx),
    (error: unknown) =>
      error instanceof BuildError &&
      error.code === "REDESIGN_PIPELINE_INCOMPLETE" &&
      /WebsiteBuildBlueprint/.test(error.message),
  );
});

// ---- WB-2b A3: the blueprint request names each route's available slots ----

void test("the SEO content blueprint request carries each route's available slots from the website blueprint", async () => {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape);
  const ctx = makeCtx({ websiteBlueprint: blueprint, competitiveLandscape: landscape });
  const requests: SEOContentBlueprintRequest[] = [];
  class CapturingPort extends FakePort {
    override async createSEOContentBlueprint(request: SEOContentBlueprintRequest) {
      requests.push(request);
      return super.createSEOContentBlueprint(request);
    }
  }
  await new RedesignContentAuthorityStage(() => new CapturingPort(makeSeoBlueprint(landscape))).run(
    ctx,
  );
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.ok(request);
  for (const route of request.routes) {
    const blueprintRoute = blueprint.payload.routes.find(
      (candidate) => candidate.route_id === route.route_id,
    );
    assert.ok(blueprintRoute, `${route.route_id} is in the website blueprint`);
    const sectionSlots = new Set(
      blueprintRoute.sections.flatMap((section) => section.content_slots),
    );
    assert.deepEqual(new Set(route.available_slots), sectionSlots);
    // Without it SEO-Bot plans the site's links and asks for none in the copy.
    assert.deepEqual(
      route.link_placements,
      linkPlacementsByRoute(blueprint)[route.route_id],
      `${route.route_id} says where it can show a link`,
    );
    assert.ok(route.link_placements?.includes("related"));
  }
});

// ---- WB-1: accepted content is not bought twice ----------------------------
//
// The runner clears ctx.resume when an earlier stage's checkpoint is refused
// (a version bump, a changed dependency). That ends checkpoint reuse; it does
// not make the content this build already bought stale. Reuse keys on the
// run's resume intent plus the persisted chain's own lineage.

/** A first run that bought and persisted the whole content chain. */
async function boughtChain(): Promise<BuildContext> {
  rmSync(clientAssetRoot({ clientId: CLIENT_ID, buildId: BUILD_ID }), {
    recursive: true,
    force: true,
  });
  return acceptedChain();
}

function resumedAfter(first: BuildContext, overrides: Partial<BuildContext>): BuildContext {
  return makeCtx({
    websiteBlueprint: first.websiteBlueprint,
    competitiveLandscape: first.competitiveLandscape,
    ...overrides,
  });
}

function recordingFor(first: BuildContext): RecordingPort {
  return new RecordingPort(
    new FakePort(makeSeoBlueprint(first.competitiveLandscape as ReturnType<typeof makeLandscape>)),
  );
}

void test("WB-1: a refused earlier checkpoint with intact lineage does not re-buy accepted content", async () => {
  const first = await boughtChain();
  // resume cleared by the runner's refusal; the run is still a resume. SEO-Bot
  // was never preflighted on this run and is not needed.
  const ctx = resumedAfter(first, {
    resume: false,
    resumeIntent: true,
    seoBuildIntelligencePreflight: undefined,
  });
  const recording = recordingFor(first);
  await new RedesignContentAuthorityStage(() => recording).run(ctx);
  assert.deepEqual(recording.calls, [], "nothing was bought again");
  assert.equal(ctx.seoContentBlueprint?.artifact_id, first.seoContentBlueprint?.artifact_id);
  assert.equal(ctx.pageContentContract?.artifact_id, first.pageContentContract?.artifact_id);
  assert.equal(
    ctx.structuredContentPackage?.artifact_id,
    first.structuredContentPackage?.artifact_id,
    "the accepted prose is the prose the build keeps",
  );
});

void test("WB-1: a run whose resume intent was revoked for a changed spec digest buys the chain again", async () => {
  const first = await boughtChain();
  // The runner revokes the intent when a completed stage is bound to another
  // spec digest; a run that is not a resume never reuses either.
  for (const flags of [{ resume: false, resumeIntent: false }, { resume: false }]) {
    const ctx = resumedAfter(first, flags);
    const recording = recordingFor(first);
    await new RedesignContentAuthorityStage(() => recording).run(ctx);
    assert.deepEqual(recording.calls, ["createSEOContentBlueprint", "createStructuredContent"]);
  }
});

void test("WB-1: a re-purchase still requires preflight evidence", async () => {
  const first = await boughtChain();
  const ctx = resumedAfter(first, {
    resume: false,
    resumeIntent: false,
    seoBuildIntelligencePreflight: undefined,
  });
  const recording = recordingFor(first);
  await assert.rejects(
    () => new RedesignContentAuthorityStage(() => recording).run(ctx),
    (error: unknown) =>
      error instanceof BuildError && error.code === "REDESIGN_PIPELINE_INCOMPLETE",
  );
  assert.deepEqual(recording.calls, []);
});

void test("WB-1: a persisted chain whose lineage no longer matches the run is refused, never reused", async () => {
  const first = await boughtChain();
  // The spec's route set changed under the same build: the persisted
  // blueprint no longer answers this spec.
  const routesChanged = resumedAfter(first, { resume: false, resumeIntent: true });
  routesChanged.domainSpec.routes = [
    ...routesChanged.domainSpec.routes,
    { slug: "/pricing", title: "Pricing", components: ["hero"] },
  ] as BuildContext["domainSpec"]["routes"];
  const recording = recordingFor(first);
  await assert.rejects(
    () => new RedesignContentAuthorityStage(() => recording).run(routesChanged),
    (error: unknown) => error instanceof BuildError && error.code === "ROUTE_SET_MISMATCH",
  );
  assert.deepEqual(
    recording.calls,
    [],
    "a mismatched chain is neither reused nor silently re-bought",
  );

  // This run accepted a different landscape than the persisted chain cites.
  const other = makeLandscape({
    donorDomains: Array.from({ length: 10 }, (_, index) => `other-${index}.example.com`),
  });
  const landscapeChanged = makeCtx({
    websiteBlueprint: makeWebsiteBlueprint(other),
    competitiveLandscape: other,
    resume: false,
    resumeIntent: true,
  });
  await assert.rejects(
    () => new RedesignContentAuthorityStage(() => recording).run(landscapeChanged),
    (error: unknown) =>
      error instanceof BuildError && error.code === "COMPETITIVE_LANDSCAPE_MISMATCH",
  );
  assert.deepEqual(recording.calls, []);
});
