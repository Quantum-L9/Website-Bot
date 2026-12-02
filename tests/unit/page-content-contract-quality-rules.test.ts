// L9_META: layer=test, role=page_content_contract_quality_rules, status=active, version=1.0.0
//
// Campaign 8, lane X-1 (RC2): the page-content contract compiled from the
// committed QAP spec carries the shared presentation and quality rules for
// every route and section, and the checker's local rule constants still equal
// the shared ones (src/validation/site-quality/checks.ts reads its own copy
// until lane WB-2 moves it onto the shared package).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CONTENT_RULES_VERSION,
  canonicalJson,
  FUNCTIONAL_SECTION_RENDERERS,
  NO_REPEAT_RULE,
  type PageContentRouteQualityRules,
  type PageContentSectionQualityRules,
  PRODUCER_PRESENTATION_LIMITS,
  PRODUCER_SECTION_SUBSTANCE_MIN_WORDS,
  RENDERED_CONTROL_LIMITS,
  RENDERED_CROSS_CLIENT_LITERALS,
  RENDERED_INTERNAL_LABELS,
  RENDERED_MAIN_TEXT_WORD_FLOORS,
  RENDERED_UTILITY_ROUTE_PREFIXES,
  routeClassForPath,
  type SEOContentBlueprintArtifact,
  type SEOContentBlueprintV1,
  sealIntelligenceArtifact,
  WEBSITE_INTELLIGENCE_SCHEMAS,
} from "@quantum-l9/bot-interop";
import { parse } from "yaml";
import { isRegisteredSection } from "../../astro_template/src/components/SectionRegistry.js";
import { compilePageContentContract } from "../../src/intelligence/compile-page-content-contract.js";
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
} from "../../src/intelligence/WebsiteBuildBlueprintCompiler.js";
import { validateDomainSpec } from "../../src/pipeline/validateDomainSpec.js";
import {
  DEFAULT_OPTIONS,
  DEFAULT_WORD_FLOORS,
  floorFor,
} from "../../src/validation/site-quality/checks.js";

const QAP_SPEC_PATH = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";

/** Compile the committed QAP spec into a page-content contract, spec-only, as the pipeline does. */
function compileQapContract(
  extra: {
    primaryNavigationLabels?: string[];
    primaryCta?: { label: string; action_keys: string[] };
  } = {},
) {
  const spec = validateDomainSpec(parse(readFileSync(QAP_SPEC_PATH, "utf8")), QAP_SPEC_PATH);
  const clientVision = resolveClientVision(spec);
  const firstParty = firstPartyAuthorityFromSpec(spec);
  const website = compileWebsiteBuildBlueprint({
    clientId: spec.client_id,
    buildId: "x1-quality-rules",
    producerVersion: "3.1.0",
    specRoutes: spec.routes.map((route) => ({
      route_id: route.slug,
      path: route.slug,
      purpose: route.title,
      spec_components: route.components,
    })),
    baseline: spec.routes,
    firstPartyAuthority: firstParty,
    patternPortfolio: { patterns: [] },
    clientVision,
    designReferenceIntelligence: deriveDesignReferenceIntelligence(resolveDesignReferenceSet(spec)),
    paletteAuthority: resolvePaletteAuthority({ spec, clientVision }),
    model: {},
  } as CompileWebsiteBuildBlueprintInput);
  const seoPayload: SEOContentBlueprintV1 = {
    schema: WEBSITE_INTELLIGENCE_SCHEMAS.seoContentBlueprint,
    first_party_authority: firstParty,
    batch_size: 5,
    batch_count: 1,
    routes: website.payload.routes.map((route) => ({
      route_id: route.route_id,
      path: route.path,
      search_intent: { primary: route.purpose, secondary: [], journey_stage: "commercial" },
      targets: { primary_query: route.purpose, supporting_queries: [], topics: [], entities: [] },
      requirements: [],
      competitive_gaps: [],
      internal_links: [],
      aeo_geo: { answer_targets: [], schema_requirements: [] },
      metadata: { title_requirements: [], description_requirements: [] },
      forbidden_claims: [],
      acceptance_tests: [],
    })),
  } as SEOContentBlueprintV1;
  const seo: SEOContentBlueprintArtifact = sealIntelligenceArtifact({
    artifact_type: "seo_content_blueprint",
    client_id: spec.client_id,
    build_id: "x1-quality-rules",
    producer: { repo: "SEO-Bot", version: "2.1.0" },
    produced_at: "2026-11-29T00:00:00.000Z",
    payload: seoPayload,
  });
  return compilePageContentContract({
    websiteBlueprint: website,
    seoBlueprint: seo,
    businessFacts: [],
    compilerVersion: "x1-test",
    ...extra,
  });
}

test("the QAP contract carries quality rules for every route and every section", () => {
  const contract = compileQapContract();
  assert.equal(contract.routes.length, 5);
  const rules = contract.quality_rules;
  assert.ok(rules, "quality_rules is compiled");
  assert.equal(rules.rules_version, CONTENT_RULES_VERSION);
  assert.deepEqual(
    rules.routes.map((route) => route.route_id),
    contract.routes.map((route) => route.route_id),
  );
  for (const route of contract.routes) {
    const routeRules: PageContentRouteQualityRules | undefined = rules.routes.find(
      (candidate) => candidate.route_id === route.route_id,
    );
    assert.ok(routeRules, `${route.route_id} has route rules`);
    assert.equal(routeRules.path, route.path);
    assert.equal(routeRules.route_class, routeClassForPath(route.path));
    assert.equal(
      routeRules.main_text_word_floor,
      RENDERED_MAIN_TEXT_WORD_FLOORS[routeRules.route_class],
    );
    assert.deepEqual(routeRules.no_repeat, { ...NO_REPEAT_RULE });
    assert.deepEqual(routeRules.presentation_limits.rendered, { ...RENDERED_CONTROL_LIMITS });
    assert.deepEqual(routeRules.presentation_limits.producer, { ...PRODUCER_PRESENTATION_LIMITS });
    assert.deepEqual(routeRules.internal_labels, [...RENDERED_INTERNAL_LABELS]);
    assert.deepEqual(
      routeRules.sections.map((section) => section.section_id),
      route.sections.map((section) => section.section_id),
      `${route.route_id} has rules for every section, in order`,
    );
    for (const section of routeRules.sections) {
      assert.equal(section.producer_substance_min_words, PRODUCER_SECTION_SUBSTANCE_MIN_WORDS);
      assert.equal(typeof section.functional, "boolean");
    }
  }
});

test("QAP route classes and floors are the rendered checker's", () => {
  const rules = compileQapContract().quality_rules;
  assert.ok(rules);
  const byPath = Object.fromEntries(
    rules.routes.map((route) => [route.path, [route.route_class, route.main_text_word_floor]]),
  );
  assert.deepEqual(byPath, {
    "/": ["home", 300],
    "/crm-transformation": ["content", 200],
    "/revops": ["content", 200],
    "/how-it-works": ["content", 200],
    "/contact": ["utility", 60],
  });
  for (const route of rules.routes)
    assert.equal(route.main_text_word_floor, floorFor(route.path, DEFAULT_WORD_FLOORS));
});

test("QAP final_cta sections resolve to the CTA renderer and are functional; prose is not", () => {
  const contract = compileQapContract();
  const rules = contract.quality_rules;
  assert.ok(rules);
  for (const route of contract.routes) {
    const routeRules: PageContentRouteQualityRules | undefined = rules.routes.find(
      (candidate) => candidate.route_id === route.route_id,
    );
    assert.ok(routeRules);
    for (const section of route.sections) {
      const sectionRules: PageContentSectionQualityRules | undefined = routeRules.sections.find(
        (candidate) => candidate.section_id === section.section_id,
      );
      assert.ok(sectionRules);
      if (section.component_class === "final_cta") {
        assert.equal(sectionRules.renderer, "final_cta");
        assert.equal(sectionRules.functional, true);
      }
      if (section.component_class === "hero") {
        assert.equal(sectionRules.renderer, "hero");
        assert.equal(sectionRules.functional, false);
      }
      if (section.component_class === "faq") assert.equal(sectionRules.functional, false);
    }
  }
});

test("every functional renderer is a registered template section", () => {
  for (const renderer of FUNCTIONAL_SECTION_RENDERERS)
    assert.equal(isRegisteredSection(renderer), true, renderer);
});

test("the contract records the assembled navigation, primary CTA, and eyebrow presentation", () => {
  const contract = compileQapContract({
    primaryNavigationLabels: ["Home", "CRM Transformation", "Contact"],
    primaryCta: { label: "Get AI Here", action_keys: ["get_ai_here"] },
  });
  const rules = contract.quality_rules;
  assert.ok(rules);
  assert.deepEqual(rules.primary_navigation_labels, [
    "Home",
    "CRM Transformation",
    "Contact",
  ]);
  assert.deepEqual(rules.primary_cta, {
    label: "Get AI Here",
    action_keys: ["get_ai_here"],
  });
  for (const route of rules.routes) {
    for (const section of route.sections) {
      assert.ok(section.eyebrow_presentation, `${route.route_id}/${section.section_id}`);
      if (section.renderer === "hero") {
        assert.deepEqual(section.eyebrow_presentation, {
          with_heading: "label",
          without_heading: "hidden",
        });
      }
      if (section.renderer === "prose" || section.renderer === "layout:editorial") {
        assert.deepEqual(section.eyebrow_presentation, {
          with_heading: "label",
          without_heading: "heading",
        });
      }
    }
  }
});

test("carrying the rules leaves every route object exactly as compiled before", () => {
  // The rules sit beside the routes; the route objects SEO-Bot serializes into
  // its prompts carry no new field.
  const contract = compileQapContract();
  for (const route of contract.routes) {
    assert.deepEqual(Object.keys(route).sort(), [
      "acceptance_tests",
      "business_facts",
      "forbidden_claims",
      "internal_link_requirements",
      "metadata_requirements",
      "path",
      "purpose",
      "route_id",
      "search_context",
      "sections",
    ]);
  }
  assert.equal(canonicalJson(compileQapContract()), canonicalJson(contract), "deterministic");
});

test("the rendered checker's rule constants equal the shared rule set", () => {
  assert.deepEqual(
    {
      home: DEFAULT_WORD_FLOORS.home,
      content: DEFAULT_WORD_FLOORS.content,
      utility: DEFAULT_WORD_FLOORS.utility,
    },
    { ...RENDERED_MAIN_TEXT_WORD_FLOORS },
  );
  assert.deepEqual(DEFAULT_WORD_FLOORS.utilityPrefixes, [...RENDERED_UTILITY_ROUTE_PREFIXES]);
  assert.deepEqual(DEFAULT_OPTIONS.internalLabels, [...RENDERED_INTERNAL_LABELS]);
  assert.deepEqual(DEFAULT_OPTIONS.crossClientLiterals, [...RENDERED_CROSS_CLIENT_LITERALS]);
  assert.equal(DEFAULT_OPTIONS.minDuplicateWords, NO_REPEAT_RULE.min_words);
  assert.equal(DEFAULT_OPTIONS.nearDuplicateThreshold, NO_REPEAT_RULE.near_duplicate_similarity);
  for (const path of ["/", "/contact", "/contact/thanks", "/Privacy", "/contactus", "/revops"])
    assert.equal(
      floorFor(path, DEFAULT_WORD_FLOORS),
      RENDERED_MAIN_TEXT_WORD_FLOORS[routeClassForPath(path)],
      path,
    );
});
