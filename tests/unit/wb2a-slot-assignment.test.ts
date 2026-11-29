// Campaign 8 WB-2a (RC3): content slots are assigned to the section whose
// component presents that kind of content, and FAQ structured data describes
// only FAQs a visitor can see.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import {
  assignContentSlots,
  availableSlotsForRoute,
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

void test("QAP: every section carries a slot or is reported as having none", () => {
  for (const route of QAP_ROUTES) {
    const { sections, report } = assignContentSlots([], route.components);
    const empty = sections
      .filter((section) => section.content_slots.length === 0)
      .map((section) => section.section_id);
    assert.deepEqual(report.sections_without_slots, empty, `${route.slug}: report matches`);
    assert.deepEqual(empty, [], `${route.slug}: every QAP section presents something`);
  }
});

void test("QAP: every hero owns only hero slots; slots no section presents are reported", () => {
  for (const route of QAP_ROUTES) {
    const { sections, report } = assignContentSlots([], route.components);
    const hero = sections.find((section) => section.component_class === "hero");
    assert.deepEqual(hero?.content_slots, ["primary_offer"], `${route.slug} hero`);
    assert.deepEqual(report.route_slots, ["metadata"]);
    // project_proof and local_relevance: no QAP component presents them.
    for (const slot of ["project_proof", "local_relevance"])
      assert.ok(report.unassigned_slots.includes(slot as never), `${route.slug}: ${slot} reported`);
    const onSections = new Set(sections.flatMap((section) => section.content_slots));
    const reported = [...report.route_slots, ...report.unassigned_slots];
    assert.ok(
      reported.every((slot) => !onSections.has(slot)),
      `${route.slug}: a reported slot is not also on a section`,
    );
    assert.equal(
      new Set([...onSections, ...reported]).size,
      11,
      `${route.slug}: every canonical slot accounted for`,
    );
  }
  const contact = QAP_ROUTES.find((route) => route.slug === "/contact");
  assert.ok(contact);
  const { sections, report } = assignContentSlots([], contact.components);
  assert.ok(!sections.some((section) => section.content_slots.includes("faq")));
  assert.ok(report.unassigned_slots.includes("faq"), "/contact has no FAQ renderer");
});

void test("faq is assigned only to a section rendered by the FAQ component", () => {
  const { sections, report } = assignContentSlots(
    [
      {
        section_id: "intro",
        component_class: "prose",
        objective: "",
        content_slots: ["faq", "metadata", "service_overview"],
        pattern_refs: [],
        proof_requirements: [],
      },
      {
        section_id: "questions",
        component_class: "faqs",
        objective: "",
        content_slots: ["faq"],
        pattern_refs: [],
        proof_requirements: [],
      },
    ],
    [],
  );
  assert.deepEqual(sections[0]?.content_slots, ["service_overview"]);
  assert.deepEqual(sections[1]?.content_slots, ["faq"]);
  assert.ok(!report.unassigned_slots.includes("faq"));
});

void test("QAP home: offering and differentiation slots belong to the sections that present them", () => {
  const home = QAP_ROUTES.find((route) => route.slug === "/");
  assert.ok(home);
  const { sections } = assignContentSlots([], home.components);
  const byClass = new Map(sections.map((section) => [section.component_class, section]));
  assert.deepEqual(byClass.get("problem")?.content_slots, ["differentiation"]);
  assert.deepEqual(byClass.get("crm_transformation")?.content_slots, ["service_overview"]);
  assert.deepEqual(byClass.get("revops_activation")?.content_slots, ["service_overview"]);
  assert.deepEqual(byClass.get("close_deals")?.content_slots, ["differentiation"]);
  assert.deepEqual(byClass.get("faq")?.content_slots, ["faq"]);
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

void test("available_slots for the SEO request are the route's section slots plus metadata", () => {
  const contact = QAP_ROUTES.find((route) => route.slug === "/contact");
  assert.ok(contact);
  const { sections, report } = assignContentSlots([], contact.components);
  const available = availableSlotsForRoute({ sections, ...report });
  assert.deepEqual(available, ["primary_offer", "conversion", "metadata"]);
  for (const slot of report.unassigned_slots)
    assert.ok(!available.includes(slot), `${slot} is unassigned, so not available`);
  // Absent route_slots (a route compiled before the report) still carries metadata.
  assert.ok(availableSlotsForRoute({ sections }).includes("metadata"));
});
