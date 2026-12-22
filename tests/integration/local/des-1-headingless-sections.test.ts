// L9_META: layer=test, role=headingless_section_rendered, status=active, version=1.1.0
//
// The CTO's integration replay of real model copy through the DES-1 templates
// failed site-quality-check with internal-label-visible ("section's only
// heading is its component name") on /how-it-works, /contact and /revops:
// a section whose structured copy holds only paragraph blocks and no heading
// was titled with its humanised component name. This fixture (its own, not
// the recorded QAP replay, whose authored replies always carry headings)
// builds heading-less, paragraph-only sections under every route layout
// (diagram, editorial and none), plus a heading-less closing CTA band (audit
// AUD2-D1: its heading fell back to the business name), opens the built site,
// and runs the repository's rendered-site quality checker over it. Requires the Playwright
// chromium binary; its absence fails this test, never skips it.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { BuildContext } from "../../../src/pipeline/BuildContext.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import type { SiteQualityReport } from "../../../src/validation/site-quality/checks.js";
import { runSiteQuality } from "../../../src/validation/site-quality/run.js";
import { realizeCompilerPathFixture } from "../../helpers/compilerPathFixture.js";
import { BLUEPRINT, redesignContext } from "../../helpers/redesignAssemblyFixture.js";
import { cleanupContext } from "../../helpers/siteFactoryFixture.js";

const DRAINS = "/services/drains";
// Generic component classes, as the QAP blueprint plans them; none is a
// registered section, so the route's layout renders them.
const SECTIONS = [
  { section_id: "graph", component_class: "illustrative-relationship-graph" },
  { section_id: "actions", component_class: "opportunity-to-action" },
  { section_id: "closing-note", component_class: "close-deals" },
  { section_id: "closing", component_class: "cta-banner" },
];
const PARAGRAPH = (text: string) => ({ kind: "paragraph" as const, text });

const builds: Array<{ layout: string; ctx: BuildContext; report: SiteQualityReport }> = [];

async function build(layout: "diagram" | "editorial" | null) {
  const ctx = await redesignContext({
    blueprint: BLUEPRINT.map((route) =>
      route.route_id === DRAINS ? { route_id: DRAINS, sections: SECTIONS } : route,
    ),
    routes: (routes) =>
      routes.map((route) =>
        route.route_id === DRAINS
          ? {
              ...route,
              // Paragraph-only copy: no heading, no eyebrow, in every section.
              sections: [
                {
                  section_id: "graph",
                  blocks: [
                    PARAGRAPH(
                      "A relationship graph links accounts, contacts and the people between them, so a team can follow how one record connects to the next.",
                    ),
                  ],
                },
                {
                  section_id: "actions",
                  blocks: [
                    PARAGRAPH(
                      "Each surfaced opportunity comes with the reason it was ranked and a proposed next step for a person to approve.",
                    ),
                    PARAGRAPH(
                      "Nothing is sent or changed until someone on the team has reviewed the proposed action and agreed to it.",
                    ),
                  ],
                },
                {
                  section_id: "closing-note",
                  blocks: [
                    PARAGRAPH(
                      "The work is measured by the deals that actually close, recorded as they happen rather than projected in advance.",
                    ),
                  ],
                },
                {
                  section_id: "closing",
                  blocks: [
                    PARAGRAPH(
                      "A first conversation is about the pipeline you already have and what it would take to see it clearly.",
                    ),
                  ],
                },
              ],
            }
          : route,
      ),
  });
  const drains = ctx.domainSpec.routes.find((route) => route.slug === DRAINS);
  assert.ok(drains);
  if (layout) drains.template = `layout:${layout}`;
  await realizeCompilerPathFixture(ctx);
  await new SiteBuildStage().run(ctx);
  assert.ok(ctx.distDir, "astro build produced dist");
  const report = await runSiteQuality({
    dist: ctx.distDir,
    businessName: ctx.domainSpec.business_name,
    reportPath: join(ctx.evidenceStore.rootDir, `site-quality-${layout ?? "prose"}.json`),
    pages: [DRAINS],
  });
  builds.push({ layout: layout ?? "none", ctx, report });
}

before(
  async () => {
    await build("diagram");
    await build("editorial");
    await build(null);
  },
  { timeout: 1_500_000 },
);

after(() => {
  for (const { ctx } of builds) cleanupContext(ctx);
});

void test("heading-less sections render no component-name or business-name heading under any layout", () => {
  assert.equal(builds.length, 3);
  for (const { layout, report } of builds) {
    assert.deepEqual(report.errors, [], `${layout}: ${JSON.stringify(report.errors)}`);
    const leaks = report.findings.filter((finding) =>
      ["internal-label-visible", "heading-equals-business-name"].includes(finding.check),
    );
    assert.deepEqual(leaks, [], `${layout}: ${JSON.stringify(leaks, null, 2)}`);
  }
});

/** The closing call-to-action section of a built page. */
const closingBand = (html: string): string =>
  /<section class="[^"]*intent-invite[^"]*"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";

void test("the paragraph-only copy still renders in every layout", () => {
  for (const { layout, ctx } of builds) {
    const html = readFileSync(join(ctx.distDir ?? "", "services/drains/index.html"), "utf-8");
    assert.match(html, /A relationship graph links accounts/, layout);
    assert.match(html, /Nothing is sent or changed until someone/, layout);
    assert.doesNotMatch(
      html,
      />\s*(illustrative relationship graph|opportunity to action|close deals)\s*</i,
      `${layout}: a component name is printed as text`,
    );
    assert.match(html, /A first conversation is about the pipeline/, layout);
    assert.ok(closingBand(html), `${layout}: the closing CTA band rendered`);
    assert.doesNotMatch(
      closingBand(html),
      /<h2[^>]*>\s*[^<\s]/,
      `${layout}: a heading-less CTA band invents no heading text`,
    );
  }
});

void test("a heading-less section renders no heading element (open gap M5-MIG-G10)", {
  todo: "M5-MIG-G10: Section.astro always renders its heading tag, so a section without a heading leaves an empty <h1>/<h2> in the page. Owner: L3 shell templates.",
}, () => {
  for (const { layout, ctx } of builds) {
    const html = readFileSync(join(ctx.distDir ?? "", "services/drains/index.html"), "utf-8");
    assert.doesNotMatch(closingBand(html), /<h2/, `${layout}: the CTA band`);
    assert.doesNotMatch(html, /<h[1-6][^>]*>\s*<\/h[1-6]>/, `${layout}: an empty heading`);
  }
});
