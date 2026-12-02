// L9_META: layer=test, role=content_rule_producer_renderer_parity, status=active, version=1.0.0
//
// LIVE-F-14 parity, rendered half. The SEO-Bot production projection is tested
// against a real compiled contract in tests/build-intelligence/
// rendered-content-findings.test.ts; this test assembles and builds the same
// kind of contract through the real Astro renderer, then extracts the rendered
// DOM in Chromium. It proves the presentation facts the producer projection
// relies on: an eyebrow is a label, not paragraph prose, and the primary
// navigation labels are recognized as navigation controls. It does not claim
// word-count equality: templates add chrome and controls the producer never
// authored, which is a documented presentation difference, not a parity defect.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import type { BuildContext } from "../../../src/pipeline/BuildContext.js";
import { SiteAssemblerStage } from "../../../src/stages/SiteAssemblerStage.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import {
  checkPage,
  DEFAULT_OPTIONS,
  type PageModel,
} from "../../../src/validation/site-quality/checks.js";
import {
  extractSite,
  serveDirectory,
} from "../../../src/validation/site-quality/extract-page.js";
import { launchChromium } from "../../../src/validation/site-quality/run.js";
import { redesignContext } from "../../helpers/redesignAssemblyFixture.js";
import { cleanupContext } from "../../helpers/siteFactoryFixture.js";

let ctx: BuildContext;
const pages: PageModel[] = [];
const crossRepo = JSON.parse(
  readFileSync(
    new URL("../../fixtures/website-parity/content-rule-parity.json", import.meta.url),
    "utf8",
  ),
) as {
  contract: { quality_rules?: unknown };
  home: { sections: Array<{ section_id: string }> };
};

before(
  async () => {
    ctx = await redesignContext({ realContract: true });
    await new SiteAssemblerStage().run(ctx);
    await new SiteBuildStage().run(ctx);
    assert.ok(ctx.distDir, "astro check + astro build produced dist");
    const navLabels = ctx.pageContentContract?.payload.quality_rules?.primary_navigation_labels ?? [];
    const session = await launchChromium();
    const server = await serveDirectory(ctx.distDir);
    try {
      const extracted = await extractSite(
        session.browser,
        server.url,
        ctx.domainSpec.routes.map((route) => route.slug),
        navLabels,
      );
      pages.push(...extracted);
    } finally {
      await server.close();
      await session.close();
    }
  },
  { timeout: 900_000 },
);

after(() => {
  if (ctx) cleanupContext(ctx);
});

test("the real renderer presents the authored eyebrow as a label, not paragraph prose", () => {
  const home = pages.find((page) => page.path === "/");
  assert.ok(home, "home was extracted");
  const eyebrow = "since 2001";
  assert.ok(
    home.labels.some((label) => label.toLowerCase() === eyebrow),
    JSON.stringify(home.labels),
  );
  assert.equal(
    home.paragraphs.some((paragraph) => paragraph.toLowerCase() === eyebrow),
    false,
  );
  const findings = checkPage(home, {
    ...DEFAULT_OPTIONS,
    businessName: ctx.domainSpec.business_name,
    primaryNavigationLabels:
      ctx.pageContentContract?.payload.quality_rules?.primary_navigation_labels ?? [],
  });
  assert.equal(
    findings.some(
      (finding) =>
        finding.check === "run-on-text" &&
        finding.evidence?.toLowerCase().includes(eyebrow) === true,
    ),
    false,
  );
});

test("the real renderer marks the contract's primary navigation labels as navigation controls", () => {
  const home = pages.find((page) => page.path === "/");
  assert.ok(home, "home was extracted");
  const expected =
    ctx.pageContentContract?.payload.quality_rules?.primary_navigation_labels ?? [];
  assert.ok(expected.length > 0, "the fixture contract carries primary navigation labels");
  for (const label of expected) {
    assert.ok(
      home.controls.some((control) => control.text === label && control.inPrimaryNav),
      `${label} is a primary navigation control: ${JSON.stringify(home.controls)}`,
    );
  }
});

test("the compiled contract and home package are the exported cross-repo fixture", () => {
  assert.deepEqual(
    ctx.pageContentContract?.payload.quality_rules,
    crossRepo.contract.quality_rules,
    "the same contract quality rules are exported for SEO-Bot",
  );
  const sections = new Map(
    ctx.structuredContentPackage?.payload.routes
      .find((route) => route.route_id === "/")
      ?.sections.map((section) => [section.section_id, section]) ?? [],
  );
  for (const expected of crossRepo.home.sections) {
    assert.deepEqual(
      sections.get(expected.section_id),
      expected,
      `${expected.section_id} matches the exported home package`,
    );
  }
});
