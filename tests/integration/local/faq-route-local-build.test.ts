// L9_META: layer=test, role=faq_route_local_build_proof, status=active, version=1.0.0
//
// Campaign 10 F-008 build proof: a REDESIGN_IMPROVE site with FAQ sections on
// two routes is serialized, assembled and built with the real SiteBuildStage
// (astro check + astro build), then judged by the rendered-site quality checker
// in Chromium with the options the factory stage derives. Each built page's
// FAQPage JSON-LD matches the pairs it shows, no other page carries one, and a
// seeded edit to one page's JSON-LD is caught. Every business and question here
// is synthetic.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { setSection } from "../../../src/services/content/sectionContent.js";
import { RedesignSchemaSerializerStage } from "../../../src/stages/RedesignSchemaSerializerStage.js";
import { SiteAssemblerStage } from "../../../src/stages/SiteAssemblerStage.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import { faqOptions } from "../../../src/stages/SiteQualityCheckStage.js";
import { runSiteQuality } from "../../../src/validation/site-quality/run.js";
import { drainFaqContext } from "../../helpers/redesignAssemblyFixture.js";
import { cleanupContext, fixtureContext } from "../../helpers/siteFactoryFixture.js";

const FAQ_CHECKS = new Set(["faq-jsonld-mismatch", "required-faq-missing"]);

void test("built redesign pages carry route-local FAQPage JSON-LD that matches the visible FAQ", {
  timeout: 900_000,
}, async () => {
  const ctx = await drainFaqContext([
    { question: "What is hydro-jetting?", answer: "High-pressure water cleaning." },
    { question: "Is a question without an answer shown?", answer: " " },
  ]);
  try {
    await new RedesignSchemaSerializerStage().run(ctx);
    await new SiteAssemblerStage().run(ctx);
    await new SiteBuildStage().run(ctx);
    assert.ok(ctx.distDir, "astro check + astro build produced dist");
    const options = faqOptions(ctx);
    assert.deepEqual([...(options.requiredFaqRoutes ?? [])].sort(), ["/", "/services/drains"]);

    const judge = async (name: string) => {
      const report = await runSiteQuality({
        dist: ctx.distDir as string,
        businessName: ctx.domainSpec.business_name,
        reportPath: join(ctx.outputDir, "..", `${name}.site-quality.json`),
        options,
      });
      assert.deepEqual(report.errors, []);
      return report.findings
        .filter((finding) => FAQ_CHECKS.has(finding.check))
        .map((finding) => [finding.page, finding.check, finding.detail]);
    };

    assert.deepEqual(await judge("clean"), []);
    const drains = join(ctx.distDir, "services", "drains", "index.html");
    const html = readFileSync(drains, "utf-8");
    assert.ok(html.includes("What is hydro-jetting?"));
    assert.ok(!html.includes("Is a question without an answer shown?"));

    // Seeded mismatch: the JSON-LD answer no longer says what the page shows.
    writeFileSync(
      drains,
      html.replace('"text":"High-pressure water cleaning."', '"text":"Low-pressure rinse."'),
    );
    const seeded = await judge("seeded");
    assert.equal(seeded.length, 1);
    assert.equal(seeded[0][0], "/services/drains");
    assert.equal(seeded[0][1], "faq-jsonld-mismatch");
  } finally {
    cleanupContext(ctx);
  }
});

void test("built COPY pages carry FAQPage JSON-LD grounded in the visible FAQ; a mismatch fails", {
  timeout: 900_000,
}, async () => {
  const ctx = fixtureContext({
    routes: [
      { slug: "/", title: "Home", components: ["hero", "about"] },
      { slug: "/faq", title: "FAQ", components: ["faq"] },
    ],
  });
  setSection(ctx.generatedContent, "/faq:faq", {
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
  ctx.generatedSchemas.set("FAQPage", {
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
  try {
    await new SiteAssemblerStage().run(ctx);
    await new SiteBuildStage().run(ctx);
    assert.ok(ctx.distDir, "astro check + astro build produced dist");
    const options = faqOptions(ctx);
    const judge = async (name: string) => {
      const report = await runSiteQuality({
        dist: ctx.distDir as string,
        businessName: ctx.domainSpec.business_name,
        reportPath: join(ctx.outputDir, "..", `${name}.copy.site-quality.json`),
        options,
      });
      assert.deepEqual(report.errors, []);
      return report.findings
        .filter((finding) => FAQ_CHECKS.has(finding.check))
        .map((finding) => [finding.page, finding.check, finding.severity]);
    };
    assert.deepEqual(await judge("clean"), []);
    const faqHtml = join(ctx.distDir, "faq", "index.html");
    const html = readFileSync(faqHtml, "utf-8");
    assert.ok(html.includes("Do you offer a warranty?"));
    writeFileSync(
      faqHtml,
      html.replace('"text":"Yes, one year on parts and labor."', '"text":"No warranty."'),
    );
    assert.deepEqual(await judge("seeded"), [["/faq", "faq-jsonld-mismatch", "fail"]]);
  } finally {
    cleanupContext(ctx);
  }
});
