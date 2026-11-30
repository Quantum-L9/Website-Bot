// L9_META: layer=test, role=seo_blueprint_available_slots, status=active, version=1.0.0
//
// Campaign 8 WB-2b A3: the SEO content blueprint request tells SEO-Bot which
// content slots each route can present, built from the same website blueprint
// the page-content contract compiler places requirements on; and a required
// requirement aimed only at slots its route cannot present is recorded as
// unplaceable instead of failing the compile.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  availableSlotsErrors,
  type ContentSlot,
  type SEOContentBlueprintArtifact,
  type SEOContentBlueprintV1,
  type SEOContentRequirement,
  sealIntelligenceArtifact,
  WEBSITE_INTELLIGENCE_SCHEMAS,
  type WebsiteBuildBlueprintArtifact,
} from "@quantum-l9/bot-interop";
import { parse } from "yaml";
import {
  availableSlotsByRoute,
  availableSlotsForRoute,
  compilePageContentContract,
} from "../../src/intelligence/compile-page-content-contract.js";
import {
  deriveDesignReferenceIntelligence,
  resolveClientVision,
  resolveDesignReferenceSet,
  resolvePaletteAuthority,
} from "../../src/intelligence/design-authority.js";
import { firstPartyAuthorityFromSpec } from "../../src/intelligence/first-party-authority.js";
import {
  type CompileWebsiteBuildBlueprintInput,
  compileWebsiteBuildBlueprint,
  ROUTE_LEVEL_SLOTS,
} from "../../src/intelligence/WebsiteBuildBlueprintCompiler.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";
import { seoContentBlueprintRequestRoutes } from "../../src/stages/RedesignContentAuthorityStage.js";

const QAP_SPEC_PATH = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";

function qapSpec() {
  return validateDomainSpec(parse(readFileSync(QAP_SPEC_PATH, "utf8")), QAP_SPEC_PATH);
}

/** The QAP website blueprint, compiled spec-only, as the pipeline does. */
function qapWebsiteBlueprint(): WebsiteBuildBlueprintArtifact {
  const spec = qapSpec();
  const clientVision = resolveClientVision(spec);
  return compileWebsiteBuildBlueprint({
    clientId: spec.client_id,
    buildId: "wb-2b-available-slots",
    producerVersion: "3.1.0",
    specRoutes: spec.routes.map((route) => ({
      route_id: route.slug,
      path: route.slug,
      purpose: route.title,
      spec_components: route.components,
    })),
    baseline: spec.routes,
    firstPartyAuthority: firstPartyAuthorityFromSpec(spec),
    patternPortfolio: { patterns: [] },
    clientVision,
    designReferenceIntelligence: deriveDesignReferenceIntelligence(resolveDesignReferenceSet(spec)),
    paletteAuthority: resolvePaletteAuthority({ spec, clientVision }),
    model: {},
  } as CompileWebsiteBuildBlueprintInput);
}

function requirement(requirementId: string, targetSlots: ContentSlot[]): SEOContentRequirement {
  return {
    requirement_id: requirementId,
    target_slots: targetSlots,
    placement: "FIRST_MATCH",
    required_topics: [],
    required_entities: [],
    questions: [],
    proof_needed: [],
    required: true,
  };
}

function seoBlueprintFor(
  website: WebsiteBuildBlueprintArtifact,
  requirementsFor: (routeId: string) => SEOContentRequirement[],
): SEOContentBlueprintArtifact {
  const payload = {
    schema: WEBSITE_INTELLIGENCE_SCHEMAS.seoContentBlueprint,
    first_party_authority: website.payload.provenance.first_party_authority,
    batch_size: 4,
    batch_count: 2,
    routes: website.payload.routes.map((route) => ({
      route_id: route.route_id,
      path: route.path,
      search_intent: { primary: route.purpose, secondary: [], journey_stage: "commercial" },
      targets: { primary_query: route.purpose, supporting_queries: [], topics: [], entities: [] },
      requirements: requirementsFor(route.route_id),
      competitive_gaps: [],
      internal_links: [],
      aeo_geo: { answer_targets: [], schema_requirements: [] },
      metadata: { title_requirements: [], description_requirements: [] },
      forbidden_claims: [],
      acceptance_tests: [],
    })),
  } as SEOContentBlueprintV1;
  return sealIntelligenceArtifact({
    artifact_type: "seo_content_blueprint",
    client_id: website.client_id,
    build_id: website.build_id,
    producer: { repo: "SEO-Bot", version: "2.1.0" },
    produced_at: "2026-11-29T00:00:00.000Z",
    payload,
  });
}

test("a blueprint request built from the QAP spec carries available slots for all five routes", () => {
  const spec = qapSpec();
  const website = qapWebsiteBlueprint();
  const routes = seoContentBlueprintRequestRoutes(spec, availableSlotsByRoute(website));
  assert.equal(routes.length, 5);
  assert.deepEqual(
    routes.map((route) => route.route_id),
    spec.routes.map((route) => route.slug),
  );
  for (const route of routes) {
    const blueprintRoute = website.payload.routes.find(
      (candidate) => candidate.route_id === route.route_id,
    );
    assert.ok(blueprintRoute, `${route.route_id} is in the website blueprint`);
    assert.ok(route.available_slots, `${route.route_id} carries available_slots`);
    assert.ok(route.available_slots.length > 0, `${route.route_id} presents at least one slot`);
    assert.deepEqual(availableSlotsErrors(route.available_slots), []);
    // Exactly the slots the contract compiler can place a requirement on.
    assert.deepEqual(route.available_slots, availableSlotsForRoute(blueprintRoute));
  }
});

test("a request route the website blueprint does not describe stays unconstrained", () => {
  const [first] = seoContentBlueprintRequestRoutes(qapSpec(), {});
  assert.ok(first);
  assert.equal("available_slots" in first, false);
});

/**
 * The QAP blueprint with `slot` removed from every section of `routeId`, the
 * shape a route has when no section presents that slot. Resealed so the
 * artifact stays content-addressed.
 */
function withoutSlot(
  website: WebsiteBuildBlueprintArtifact,
  routeId: string,
  slot: ContentSlot,
): WebsiteBuildBlueprintArtifact {
  const payload = structuredClone(website.payload);
  for (const route of payload.routes) {
    if (route.route_id !== routeId) continue;
    for (const section of route.sections) {
      section.content_slots = section.content_slots.filter((candidate) => candidate !== slot);
    }
  }
  return sealIntelligenceArtifact({
    artifact_type: "website_build_blueprint",
    client_id: website.client_id,
    build_id: website.build_id,
    producer: website.producer,
    produced_at: website.produced_at,
    input_refs: website.input_refs,
    payload,
  });
}

test("on QAP, a required requirement aimed at a slot its route cannot present is recorded, and the route still compiles", () => {
  const routeId = "/contact";
  const website = withoutSlot(qapWebsiteBlueprint(), routeId, "faq");
  const available = availableSlotsByRoute(website);
  assert.ok(available[routeId], `${routeId} is a QAP route`);
  assert.ok(!available[routeId].includes("faq"));
  const placeable = available[routeId][0];
  assert.ok(placeable);

  const seo = seoBlueprintFor(website, (candidate) =>
    candidate === routeId
      ? [requirement("req-unavailable", ["faq"]), requirement("req-placeable", [placeable])]
      : [],
  );
  const contract = compilePageContentContract({
    websiteBlueprint: website,
    seoBlueprint: seo,
    businessFacts: [],
    compilerVersion: "wb-2b-test",
    availableSlots: available,
  });
  assert.deepEqual(contract.compiler.unplaceable_requirements, [
    {
      route_id: routeId,
      requirement_id: "req-unavailable",
      target_slots: ["faq"],
      available_slots: available[routeId],
    },
  ]);
  const route = contract.routes.find((candidate) => candidate.route_id === routeId);
  const placed = route?.sections.flatMap((section) => section.content_requirements.requirement_ids);
  assert.ok(placed?.includes("req-placeable"));
  assert.ok(!placed?.includes("req-unavailable"));
});

test("route-level metadata is not an available requirement slot; route metadata has its own channel", () => {
  // Campaign 8 WB-2c: every route carries a metadata slot, but at route level
  // (ROUTE_LEVEL_SLOTS), never on a section. Requirements are placed only on
  // sections, so metadata stays out of available_slots.
  const website = qapWebsiteBlueprint();
  for (const route of website.payload.routes) {
    for (const slot of ROUTE_LEVEL_SLOTS) {
      assert.ok(
        !availableSlotsForRoute(route).includes(slot),
        `${route.route_id} must not offer route-level ${slot}`,
      );
    }
  }
  // A required requirement aimed only at metadata is recorded, not thrown; the
  // route's title and description requirements still reach the contract.
  const seo = seoBlueprintFor(website, (routeId) =>
    routeId === "/" ? [requirement("req-meta", ["metadata"])] : [],
  );
  const payload = structuredClone(seo.payload);
  const home = payload.routes.find((route) => route.route_id === "/");
  assert.ok(home);
  home.metadata.title_requirements = ["name the service"];
  const contract = compilePageContentContract({
    websiteBlueprint: website,
    seoBlueprint: sealIntelligenceArtifact({
      artifact_type: "seo_content_blueprint",
      client_id: seo.client_id,
      build_id: seo.build_id,
      producer: seo.producer,
      produced_at: seo.produced_at,
      payload,
    }),
    businessFacts: [],
    compilerVersion: "wb-2c-test",
    availableSlots: availableSlotsByRoute(website),
  });
  assert.deepEqual(
    contract.compiler.unplaceable_requirements?.map((entry) => entry.requirement_id),
    ["req-meta"],
  );
  assert.deepEqual(
    contract.routes.find((route) => route.route_id === "/")?.metadata_requirements.title,
    ["name the service"],
  );
});
