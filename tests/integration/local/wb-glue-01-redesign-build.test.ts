// L9_META: layer=test, role=redesign_blueprint_build_proof, status=active, version=1.0.0
//
// WB-GLUE-01 build proof: the REDESIGN_IMPROVE assembly — blueprint section
// order, accepted structured copy, client-first images — passes `astro check`
// and `astro build`, and the built HTML carries the structured content as real
// semantic elements with exactly one H1 and each planned image once. This runs
// the real SiteBuildStage (npm install + astro check + astro build); no browser.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import { realizeCompilerPathFixture } from "../../helpers/compilerPathFixture.js";
import { LEAD_FORM, redesignContext, sha256 } from "../../helpers/redesignAssemblyFixture.js";
import { cleanupContext } from "../../helpers/siteFactoryFixture.js";

const count = (html: string, pattern: RegExp): number => html.match(pattern)?.length ?? 0;
const occurrences = (html: string, literal: string): number => html.split(literal).length - 1;

void test("a REDESIGN_IMPROVE site builds and renders structured copy semantically, in blueprint order", {
  timeout: 900_000,
}, async () => {
  const ctx = await redesignContext({
    provided: [
      { id: "brand-logo", intendedPlacement: "global:logo" },
      { id: "storefront", intendedPlacement: "/:hero" },
      { id: "repair-van", intendedPlacement: "/:service#repairs" },
      { id: "new-heater", intendedPlacement: "/:service#installs" },
      { id: "crew-photo", intendedPlacement: "/:team#story" },
    ],
  });
  try {
    await realizeCompilerPathFixture(ctx);
    await new SiteBuildStage().run(ctx);
    assert.ok(ctx.distDir, "astro check + astro build produced dist");
    const html = readFileSync(join(ctx.distDir, "index.html"), "utf-8");

    // Exactly one H1 — the approved hero heading — and no duplicate hero image.
    assert.equal(count(html, /<h1[\s>]/g), 1);
    assert.match(html, /<h1[^>]*>Fixture Plumbing That Shows Up<\/h1>/);
    for (const placement of ["/:hero", "/:service#repairs", "/:service#installs", "/:team#story"]) {
      const asset = ctx.resolvedImages?.get(placement);
      assert.ok(asset, placement);
      assert.equal(
        occurrences(html, `src="/images/${asset.outputFileName}"`),
        1,
        `${placement} renders exactly once`,
      );
      // Compiler-path pictures carry the planned placement, not the assembler source mark.
      const tag = html.slice(html.indexOf(`src="/images/${asset.outputFileName}"`));
      assert.ok(
        tag.slice(0, tag.indexOf(">")).includes(`data-image-slot="${placement}"`),
        `${placement} is rendered as a protected client asset`,
      );
      // Published bytes equal the client's original bytes.
      assert.equal(
        sha256(readFileSync(join(ctx.distDir, "images", asset.outputFileName))),
        sha256(readFileSync(asset.originalPath ?? "")),
      );
    }
    // Compiler pictures keep the file's aspect ratio; inset treatment is the fixture presentation.
    const css = readdirSync(join(ctx.distDir, "_astro"))
      .filter((name) => name.endsWith(".css"))
      .map((name) => readFileSync(join(ctx.distDir as string, "_astro", name), "utf-8"))
      .join("\n");
    assert.match(css, /\.picture-inset/, "compiler pictures use the inset treatment");
    assert.match(html, /data-section-id="hero"/);
    assert.doesNotMatch(html, /class="hero hero--image"/);
    const logo = ctx.resolvedImages?.get("global:logo");
    assert.ok(logo);
    // Brand mark rendering is presentation-owned; a resolved logo still ships its bytes.
    assert.equal(
      sha256(readFileSync(join(ctx.distDir, "images", logo.outputFileName))),
      sha256(readFileSync(logo.originalPath ?? "")),
    );

    // Blueprint order, by section identity.
    const order = [...html.matchAll(/data-section-id="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(order, [
      "hero",
      "how",
      "repairs",
      "installs",
      "story",
      "proof",
      "questions",
      "closing",
    ]);

    // Semantic structures, text unchanged.
    assert.match(html, /<ul[^>]*>\s*<li[^>]*>Leaks<\/li>\s*<li[^>]*>Clogs<\/li>\s*<\/ul>/);
    assert.match(
      html,
      /<ol class="[^"]*steps[^"]*"[^>]*>[\s\S]*?<li[^>]*>Call us<\/li>[\s\S]*?<li[^>]*>We fix it<\/li>[\s\S]*?<\/ol>/,
    );
    assert.match(html, /They fixed it the same day\./);
    assert.match(html, /A\. Customer/);
    assert.match(
      html,
      /<dt class="faq__question"[^>]*>Do you work weekends\?<\/dt>\s*<dd class="faq__answer"[^>]*>Yes, by appointment\.<\/dd>/,
    );
    // Verified CTAs only; the unverified "call_now" and external actions render no link.
    assert.match(html, /href="\/contact#quote"[^>]*>[\s\S]*?Request a quote/);
    // The external "Book a repair" CTA only renders as a link, so its absent label proves it.
    for (const absent of ["Call now", "Book a repair"]) {
      assert.ok(!html.includes(absent), `${absent} must not render`);
    }
    // Compiler templates do not emit the assembler related-links nav; unpublished targets stay out.
    assert.doesNotMatch(html, /\/nowhere/);

    // A trust section renders its accepted bullets semantically, with no template heading.
    assert.match(html, /<ul[^>]*>\s*<li[^>]*>Licensed<\/li>\s*<li[^>]*>Insured<\/li>\s*<\/ul>/);
    assert.match(html, /<h2[^>]*>Why neighbors trust us<\/h2>/);
    assert.doesNotMatch(html, /The Safe Haven Standard/);
    // Compiler stack layout renders both service sections; it has no assembler service-card grid.
    assert.match(html, /data-section-id="repairs"/);
    assert.match(html, /data-section-id="installs"/);

    // The contact section's structured copy renders above the verified form.
    const contact = readFileSync(join(ctx.distDir, "contact", "index.html"), "utf-8");
    assert.match(contact, /data-section-id="form"/);
    assert.match(contact, /Contact us/);
    assert.match(contact, /Tell us what you need\./);
    assert.ok(contact.includes(`<form method="post" action="${LEAD_FORM}"`));
    assert.equal(count(contact, /<h1[\s>]/g), 1);
  } finally {
    cleanupContext(ctx);
  }
});
