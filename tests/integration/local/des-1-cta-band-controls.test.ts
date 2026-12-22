// L9_META: layer=test, role=cta_band_control_text_rendered, status=active, version=1.0.0
//
// Live run c9-live-8 failed site-quality-check with
//   run-on-text /: control text is a run-on of title-case labels
//   "Talk to Quantum AI Partners Contact us"
// because CtaBanner wrapped the heading and the button in one link, so the
// control's text was "heading + label". This builds a site whose CTA band has
// a title-case heading (a test fixture of this file, not the recorded QAP
// fixtures), opens it in Chromium, and runs the repository's rendered-site
// quality checker over the build. The band's only control must be the CTA
// label, and the checker must report no run-on control. Requires the
// Playwright chromium binary; its absence fails this test, never skips it.

import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { BuildContext, DomainSpec } from "../../../src/pipeline/BuildContext.js";
import { LeadEndpointVerificationStage } from "../../../src/stages/LeadEndpointVerificationStage.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import { StaticDistServer } from "../../../src/validation/rendered-site.js";
import type { SiteQualityReport } from "../../../src/validation/site-quality/checks.js";
import { runSiteQuality } from "../../../src/validation/site-quality/run.js";
import { realizeCompilerPathFixture } from "../../helpers/compilerPathFixture.js";
import { cleanupContext, fixtureContext } from "../../helpers/siteFactoryFixture.js";

const LABEL = "Get AI Here";
const HEADING = "Talk to Quantum AI Partners";
const ROUTES: DomainSpec["routes"] = [
  { slug: "/", title: "Home", components: ["hero", "services_overview", "cta"] },
  { slug: "/services/advisory", title: "Advisory Services", components: ["hero"] },
  { slug: "/contact", title: "Contact", components: ["hero"] },
];

interface BandControls {
  links: Array<{ text: string; href: string }>;
  headingInsideLink: boolean;
  heading: string;
  bodyLinks: Array<{ text: string; href: string }>;
}

let ctx: BuildContext;
let controls: BandControls;
let report: SiteQualityReport;

before(
  async () => {
    ctx = fixtureContext({
      routes: ROUTES,
      seo_contract: {
        site_url: "ci-test.example.com",
        contact_email: "hello@example.com",
        contact_route: "/contact",
      },
      conversion_authority: { primary_action: LABEL, secondary_actions: [], cta_library: [LABEL] },
    });
    // Heading only, as in c9-live-8: with no sentence beside it, the old
    // link's text was exactly "heading + label", a punctuation-free run-on.
    ctx.generatedContent.set("/:cta", HEADING);
    // Offline: the contact-action check is a shape check and sends nothing.
    await new LeadEndpointVerificationStage(async () => {
      throw new Error("no network in this test");
    }).run(ctx);
    await realizeCompilerPathFixture(ctx);
    await new SiteBuildStage().run(ctx);
    assert.ok(ctx.distDir, "astro build produced dist");

    const server = await new StaticDistServer().start(ctx.distDir);
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(`${server.baseUrl}/`, { waitUntil: "load" });
      controls = (await page.evaluate(`(() => {
        const band = document.querySelector("main .section.intent-invite");
        const h2 = band.querySelector("h2");
        const links = (root, selector) =>
          [...root.querySelectorAll(selector)].map((a) => ({
            text: a.innerText.trim(),
            href: a.getAttribute("href"),
          }));
        return {
          links: links(band, "a[href]"),
          headingInsideLink: Boolean(h2.closest("a")),
          heading: h2.innerText.trim(),
          bodyLinks: links(document, "main a[href]"),
        };
      })()`)) as BandControls;
    } finally {
      await browser.close();
      await server.close();
    }

    report = await runSiteQuality({
      dist: ctx.distDir,
      businessName: ctx.domainSpec.business_name,
      reportPath: join(ctx.evidenceStore.rootDir, "site-quality-cta-band.json"),
    });
  },
  { timeout: 900_000 },
);

after(() => {
  if (ctx) cleanupContext(ctx);
});

void test("the CTA band's only control is the CTA label, outside the title-case heading", () => {
  assert.equal(controls.heading, HEADING);
  assert.equal(controls.headingInsideLink, false, "the heading is not inside a link");
  assert.deepEqual(controls.links, [{ text: LABEL, href: "/contact" }]);
});

void test("a service card's link text is the service title alone (open gap M5-MIG-G05)", {
  todo: "M5-MIG-G05: the compiler shell renders no service-card grid, so the page body links no service page. Owner: L3 shell templates.",
}, () => {
  const cards = controls.bodyLinks.filter((link) => link.href === "/services/advisory");
  assert.deepEqual(cards, [{ text: "Advisory Services", href: "/services/advisory" }]);
});

void test("the rendered-site checker reports no run-on control on the built site", () => {
  assert.deepEqual(report.errors, [], JSON.stringify(report.errors));
  const runOns = report.findings.filter((finding) =>
    ["run-on-text", "button-label-run-on", "nav-label-run-on"].includes(finding.check),
  );
  assert.deepEqual(runOns, [], JSON.stringify(runOns, null, 2));
});
