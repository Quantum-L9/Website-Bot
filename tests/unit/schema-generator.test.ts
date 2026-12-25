// L9_META: layer=source, role=tracked_file, status=active, version=1.0.0

import assert from "node:assert/strict";
import test from "node:test";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { setSection } from "../../src/services/content/sectionContent.js";
import { SchemaGeneratorStage } from "../../src/stages/SchemaGeneratorStage.js";

const FAQ_JSON =
  '[{"question":"How long does a roof last?","answer":"20-30 years."},{"question":"Do you offer inspections?","answer":"Yes, free."}]';

function stubContext(responses: string[]): { ctx: BuildContext; prompts: string[] } {
  const prompts: string[] = [];
  const queue = [...responses];
  const ctx = {
    dryRun: false,
    domainSpec: {
      business_name: "Safe Haven Roofing",
      vertical: "roofing",
      geography: { states: ["TN", "KY"], primary_state: "TN" },
      routes: [
        { slug: "/", title: "Home", components: ["hero"] },
        { slug: "/contact", title: "Contact", components: ["contact_form"] },
      ],
      seo_contract: { site_url: "safehavenrr.com", phone: "+1-615-555-0100" },
    },
    generatedSchemas: new Map<string, unknown>(),
    llm: {
      async generateSchema(prompt: string) {
        prompts.push(prompt);
        const next = queue.shift();
        if (next === undefined) throw new Error("stub exhausted");
        return next;
      },
    },
  } as unknown as BuildContext;
  return { ctx, prompts };
}

void test("site URL is normalized to https and phone flows into schemas", async () => {
  const { ctx } = stubContext([FAQ_JSON]);
  await new SchemaGeneratorStage().run(ctx);
  const organization = ctx.generatedSchemas.get("Organization") as Record<string, string>;
  assert.equal(organization.url, "https://safehavenrr.com");
  assert.equal(organization.telephone, "+1-615-555-0100");
  const crumbs = ctx.generatedSchemas.get("BreadcrumbList:/contact") as {
    itemListElement: Array<{ item: string }>;
  };
  assert.deepEqual(
    crumbs.itemListElement.map(({ item }) => item),
    ["https://safehavenrr.com/", "https://safehavenrr.com/contact/"],
  );
  const service = ctx.generatedSchemas.get("ServiceArea") as { provider: object };
  assert.deepEqual(service.provider, {
    "@type": "Organization",
    "@id": "https://safehavenrr.com/#organization",
    name: "Safe Haven Roofing",
  });
});

void test("P-6: crawled FAQ pairs the accepted content does not render are not described", async () => {
  const { ctx, prompts } = stubContext(["should-not-run"]);
  ctx.sourceSiteManifest = {
    schema: "website-bot.source-site-manifest/v1",
    sourceUrl: "https://www.safehavenrr.com/",
    crawledAt: "2026-08-13T00:00:00.000Z",
    crawlerVersion: "1.1.0",
    pages: [
      {
        url: "https://www.safehavenrr.com/faq",
        title: "FAQ",
        headings: ["How long does a roof last?", "Do you offer inspections?"],
        bodyText: "Most roofs last 20-30 years with maintenance. Yes, inspections are free.",
        depth: 1,
      },
    ],
    images: [],
    rejected: [],
    warnings: [],
  };
  await new SchemaGeneratorStage().run(ctx);
  assert.equal(prompts.length, 0);
  // No accepted FAQ section renders these pairs, so FAQPage does not describe them.
  assert.equal(ctx.generatedSchemas.get("FAQPage"), undefined);
  assert.ok(ctx.generatedSchemas.get("Organization"));
  assert.ok(ctx.generatedSchemas.get("ServiceArea"));
});

void test("reconstructing with no FAQ page omits FAQPage and does not call generateSchema", async () => {
  const { ctx, prompts } = stubContext(["should-not-run"]);
  ctx.sourceSiteManifest = {
    schema: "website-bot.source-site-manifest/v1",
    sourceUrl: "https://www.safehavenrr.com/",
    crawledAt: "2026-08-13T00:00:00.000Z",
    crawlerVersion: "1.1.0",
    pages: [
      {
        url: "https://www.safehavenrr.com/",
        headings: ["Safe Haven Roofing"],
        bodyText: "Charlotte roofing specialists.",
        depth: 0,
      },
    ],
    images: [],
    rejected: [],
    warnings: [],
  };
  await new SchemaGeneratorStage().run(ctx);
  assert.equal(prompts.length, 0);
  assert.equal(ctx.generatedSchemas.get("FAQPage"), undefined);
});

// Campaign 10 P-6 (CTO answer): FAQ content comes from the content authority,
// never from a separate ungrounded LLM call. The COPY FAQPage describes the
// complete pairs of the accepted typed FAQ sections and nothing else.
function acceptedFaqContext(): { ctx: BuildContext; prompts: string[] } {
  const { ctx, prompts } = stubContext(["should-not-run"]);
  (ctx.domainSpec as { routes: unknown[] }).routes = [
    { slug: "/", title: "Home", components: ["hero"] },
    { slug: "/faq", title: "FAQ", components: ["faq"] },
  ];
  ctx.generatedContent = new Map<string, string>();
  setSection(ctx.generatedContent, "/faq:faq", {
    component: "faq",
    heading: "Questions",
    paragraphs: [],
    steps: [],
    faqs: [
      { question: "Do you offer free inspections?", answer: "Yes, within 30 miles." },
      { question: "An unanswered question?", answer: " " },
    ],
    badges: [],
    provenance: "generated",
  });
  return { ctx, prompts };
}

void test("P-6: the COPY FAQPage comes only from accepted FAQ content; no LLM call", async () => {
  const { ctx, prompts } = acceptedFaqContext();
  await new SchemaGeneratorStage().run(ctx);
  assert.equal(prompts.length, 0);
  assert.deepEqual(ctx.generatedSchemas.get("FAQPage"), {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "Do you offer free inspections?",
        acceptedAnswer: { "@type": "Answer", text: "Yes, within 30 miles." },
      },
    ],
  });
});

void test("P-6: with no accepted FAQ content there is no FAQPage and no LLM call", async () => {
  const { ctx, prompts } = stubContext(["should-not-run"]);
  ctx.generatedContent = new Map<string, string>();
  await new SchemaGeneratorStage().run(ctx);
  assert.equal(prompts.length, 0);
  assert.equal(ctx.generatedSchemas.get("FAQPage"), undefined);
});
