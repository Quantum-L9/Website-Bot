// L9_META: layer=test, role=faq_route_local_build_proof, status=active, version=1.0.0
//
// Campaign 10 F-008 build proof: a REDESIGN_IMPROVE site with FAQ sections on
// two routes is serialized, realized and built with the real SiteBuildStage
// (astro check + astro build), then judged by the rendered-site quality checker
// in Chromium with the options the factory stage derives. Each built page shows
// its own answered questions. That each page's FAQPage JSON-LD matches them, and
// that a seeded edit is caught, is unproven: the compiler path takes no
// per-route schema input and its layout emits no FAQPage (M5-WIT-G06, #456
// F-456-14). Those proofs run as todo witnesses on the product's own markup.
// Every business and question here is synthetic.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { after, before } from "node:test";
import type { BuildContext } from "../../../src/pipeline/BuildContext.js";
import { setSection } from "../../../src/services/content/sectionContent.js";
import { RedesignSchemaSerializerStage } from "../../../src/stages/RedesignSchemaSerializerStage.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import { faqOptions } from "../../../src/stages/SiteQualityCheckStage.js";
import { runSiteQuality } from "../../../src/validation/site-quality/run.js";
import { realizeCompilerPathFixture } from "../../helpers/compilerPathFixture.js";
import { drainFaqContext } from "../../helpers/redesignAssemblyFixture.js";
import { cleanupContext, fixtureContext } from "../../helpers/siteFactoryFixture.js";

const FAQ_CHECKS = new Set(["faq-jsonld-mismatch", "required-faq-missing"]);

const FAQ_SCHEMA_GAP =
  "M5-WIT-G06: per-route schemas are not a compile input and the shell layout emits no FAQPage, so a built FAQ page carries no FAQ structured data (#456 F-456-14). Owner: L6 seam (pinned schema input) + L3 shell layout.";
const BUILD = { timeout: 900_000 };

let redesign: BuildContext;
let copy: BuildContext;

before(async () => {
  redesign = await drainFaqContext([
    { question: "What is hydro-jetting?", answer: "High-pressure water cleaning." },
    { question: "Is a question without an answer shown?", answer: " " },
  ]);
  await new RedesignSchemaSerializerStage().run(redesign);
  await realizeCompilerPathFixture(redesign);
  await new SiteBuildStage().run(redesign);
  assert.ok(redesign.distDir, "astro check + astro build produced dist");

  copy = fixtureContext({
    routes: [
      { slug: "/", title: "Home", components: ["hero", "about"] },
      { slug: "/faq", title: "FAQ", components: ["faq"] },
    ],
  });
  setSection(copy.generatedContent, "/faq:faq", {
    component: "faq",
    heading: "Questions",
    paragraphs: [],
    steps: [],
    faqs: [{ question: "Do you offer a warranty?", answer: "Yes, one year on parts and labor." }],
    badges: [],
    provenance: "source",
  });
  // The COPY FAQPage producer is a separate call: it can describe questions the
  // page never renders.
  copy.generatedSchemas.set("FAQPage", {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "An invented question the page never shows?",
        acceptedAnswer: { "@type": "Answer", text: "An invented answer." },
      },
    ],
  });
  await realizeCompilerPathFixture(copy);
  await new SiteBuildStage().run(copy);
  assert.ok(copy.distDir, "astro check + astro build produced dist");
}, BUILD);

after(() => {
  for (const ctx of [redesign, copy]) if (ctx) cleanupContext(ctx);
});

const pageFile = (ctx: BuildContext, slug: string): string =>
  join(ctx.distDir as string, slug.slice(1), "index.html");

/** The FAQ findings of the rendered-site quality checker on a built site. */
async function judge(ctx: BuildContext, name: string) {
  const report = await runSiteQuality({
    dist: ctx.distDir as string,
    businessName: ctx.domainSpec.business_name,
    reportPath: join(ctx.outputDir, "..", `${ctx.buildId}.${name}.site-quality.json`),
    options: faqOptions(ctx),
  });
  assert.deepEqual(report.errors, []);
  return report.findings
    .filter((finding) => FAQ_CHECKS.has(finding.check))
    .map((finding) => [finding.page, finding.check, finding.severity]);
}

void test("built pages show their own route's answered FAQs only", () => {
  assert.deepEqual([...(faqOptions(redesign).requiredFaqRoutes ?? [])].sort(), [
    "/",
    "/services/drains",
  ]);
  const drains = readFileSync(pageFile(redesign, "/services/drains"), "utf-8");
  assert.match(drains, /<dt[^>]*>What is hydro-jetting\?<\/dt>/);
  assert.match(drains, /<dd[^>]*>High-pressure water cleaning\.<\/dd>/);
  assert.ok(!drains.includes("Is a question without an answer shown?"));
  assert.ok(!drains.includes("Do you work weekends?"), "the home route's FAQ stays on home");
  const faq = readFileSync(pageFile(copy, "/faq"), "utf-8");
  assert.match(faq, /<dt[^>]*>Do you offer a warranty\?<\/dt>/);
  assert.ok(!faq.includes("An invented question the page never shows?"));
});

void test("built redesign pages carry route-local FAQPage JSON-LD that matches the visible FAQ (open gap M5-WIT-G06)", {
  ...BUILD,
  todo: FAQ_SCHEMA_GAP,
}, async () => {
  assert.deepEqual(await judge(redesign, "clean"), []);
  const drains = pageFile(redesign, "/services/drains");
  const html = readFileSync(drains, "utf-8");
  const answer = '"text":"High-pressure water cleaning."';
  assert.ok(html.includes(answer), "the page carries its FAQPage JSON-LD");
  // Seeded mismatch: the JSON-LD answer no longer says what the page shows.
  writeFileSync(drains, html.replace(answer, '"text":"Low-pressure rinse."'));
  assert.deepEqual(await judge(redesign, "seeded"), [
    ["/services/drains", "faq-jsonld-mismatch", "fail"],
  ]);
});

void test("built COPY pages carry FAQPage JSON-LD grounded in the visible FAQ; a mismatch fails (open gap M5-WIT-G06)", {
  ...BUILD,
  todo: FAQ_SCHEMA_GAP,
}, async () => {
  assert.deepEqual(await judge(copy, "clean"), []);
  const faq = pageFile(copy, "/faq");
  const html = readFileSync(faq, "utf-8");
  const answer = '"text":"Yes, one year on parts and labor."';
  assert.ok(html.includes(answer), "the page carries its FAQPage JSON-LD");
  writeFileSync(faq, html.replace(answer, '"text":"No warranty."'));
  assert.deepEqual(await judge(copy, "seeded"), [["/faq", "faq-jsonld-mismatch", "fail"]]);
});
