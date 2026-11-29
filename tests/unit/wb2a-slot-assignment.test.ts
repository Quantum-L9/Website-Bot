// Campaign 8 WB-2a (RC3): content slots are assigned to the section whose
// component presents that kind of content, and FAQ structured data describes
// only FAQs a visitor can see.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import {
  ensureCanonicalSlotCoverage,
  slotsForSpecComponent,
} from "../../src/intelligence/WebsiteBuildBlueprintCompiler.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import {
  faqRenderingRoutes,
  RedesignSchemaSerializerStage,
} from "../../src/stages/RedesignSchemaSerializerStage.js";
import { makeLandscape, makeWebsiteBlueprint } from "./redesign-fixtures.js";

interface SpecRoute {
  slug: string;
  components: string[];
}

const QAP_ROUTES = (
  parse(readFileSync("inputs/quantum_ai_partners/domain_spec.normalized.yaml", "utf-8")) as {
    routes: SpecRoute[];
  }
).routes;

void test("QAP: every spec section carries at least one content slot", () => {
  for (const route of QAP_ROUTES) {
    const sections = ensureCanonicalSlotCoverage([], route.components);
    const empty = sections.filter((section) => section.content_slots.length === 0);
    assert.deepEqual(
      empty.map((section) => section.component_class),
      [],
      `${route.slug}: sections without requirements`,
    );
  }
});

void test("QAP home: offering and differentiation slots belong to the sections that present them", () => {
  const home = QAP_ROUTES.find((route) => route.slug === "/");
  assert.ok(home);
  const sections = ensureCanonicalSlotCoverage([], home.components);
  const byClass = new Map(sections.map((section) => [section.component_class, section]));
  const hero = byClass.get("hero");
  assert.ok(hero);
  for (const slot of ["service_overview", "differentiation", "process", "faq", "conversion"])
    assert.ok(!hero.content_slots.includes(slot as never), `hero must not own ${slot}`);
  assert.deepEqual(byClass.get("problem")?.content_slots, ["differentiation"]);
  assert.deepEqual(byClass.get("crm_transformation")?.content_slots, ["service_overview"]);
  assert.deepEqual(byClass.get("revops_activation")?.content_slots, ["service_overview"]);
  assert.deepEqual(byClass.get("close_deals")?.content_slots, ["differentiation"]);
});

void test("component tokens match whole words only; existing substring rules are unchanged", () => {
  assert.deepEqual(slotsForSpecComponent("qualified_inquiry"), ["conversion"]);
  assert.deepEqual(slotsForSpecComponent("rediscovery_lounge"), []);
  assert.deepEqual(slotsForSpecComponent("service_area"), ["service_overview", "primary_offer"]);
  assert.deepEqual(slotsForSpecComponent("storm_damage"), [
    "local_relevance",
    "objection_handling",
  ]);
  assert.deepEqual(slotsForSpecComponent("hero"), ["primary_offer"]);
});

function faqCtx(withFaqSection: boolean): BuildContext {
  const landscape = makeLandscape();
  const blueprint = makeWebsiteBlueprint(landscape, {
    routes: [
      {
        route_id: "/",
        path: "/",
        purpose: "Home",
        sections: [
          {
            section_id: "hero",
            component_class: "hero",
            objective: "offer",
            content_slots: ["primary_offer"],
            pattern_refs: [],
            proof_requirements: [],
          },
          ...(withFaqSection
            ? [
                {
                  section_id: "questions",
                  component_class: "faq",
                  objective: "answer questions",
                  content_slots: ["faq" as const],
                  pattern_refs: [],
                  proof_requirements: [],
                },
              ]
            : []),
        ],
      },
    ],
  });
  return {
    buildIntent: "REDESIGN_IMPROVE",
    dryRun: false,
    domainSpec: {
      client_id: "c",
      business_name: "Test Biz",
      vertical: "test_service",
      geography: { states: ["TN"], primary_state: "TN" },
      routes: [{ slug: "/", title: "Home", components: ["hero"] }],
      seo_contract: { site_url: "test.example.com" },
    },
    websiteBlueprint: blueprint,
    structuredContentPackage: {
      payload: {
        routes: [
          {
            route_id: "/",
            schema_content_inputs: { faq: true },
            faqs: [{ question: "Do you travel?", answer: "Yes, across the region." }],
          },
        ],
      },
    },
    generatedSchemas: new Map<string, object>(),
  } as unknown as BuildContext;
}

void test("FAQPage is emitted for a route whose FAQ section renders the answers", async () => {
  const ctx = faqCtx(true);
  assert.deepEqual([...faqRenderingRoutes(ctx)], ["/"]);
  await new RedesignSchemaSerializerStage().run(ctx);
  const faq = ctx.generatedSchemas.get("FAQPage") as { mainEntity: unknown[] } | undefined;
  assert.equal(faq?.mainEntity.length, 1);
});

void test("FAQPage is not emitted for FAQs on a route with no FAQ section (they are never shown)", async () => {
  const ctx = faqCtx(false);
  assert.equal(faqRenderingRoutes(ctx).size, 0);
  await new RedesignSchemaSerializerStage().run(ctx);
  assert.equal(ctx.generatedSchemas.get("FAQPage"), undefined);
});
