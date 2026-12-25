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
import test, { after, before } from "node:test";
import type { BuildContext } from "../../../src/pipeline/BuildContext.js";
import { routeVisualExpectations } from "../../../src/stages/RenderedSiteValidationStage.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import { realizeCompilerPathFixture } from "../../helpers/compilerPathFixture.js";
import { LEAD_FORM, redesignContext, sha256 } from "../../helpers/redesignAssemblyFixture.js";
import { cleanupContext } from "../../helpers/siteFactoryFixture.js";

const count = (html: string, pattern: RegExp): number => html.match(pattern)?.length ?? 0;
const occurrences = (html: string, literal: string): number => html.split(literal).length - 1;

const CLIENT_IMAGES = ["/:hero", "/:service#repairs", "/:service#installs", "/:team#story"];

let ctx: BuildContext;
let distDir: string;
/** The built home page. */
let html: string;

before(
  async () => {
    ctx = await redesignContext({
      provided: [
        { id: "brand-logo", intendedPlacement: "global:logo" },
        { id: "storefront", intendedPlacement: "/:hero" },
        { id: "repair-van", intendedPlacement: "/:service#repairs" },
        { id: "new-heater", intendedPlacement: "/:service#installs" },
        { id: "crew-photo", intendedPlacement: "/:team#story" },
      ],
    });
    // This suite's package also links a page the site does not have.
    ctx.structuredContentPackage?.payload.routes
      .find((route) => route.path === "/")
      ?.internal_links.push({ target_route_id: "/nowhere", anchor_text: "Unpublished page" });
    await realizeCompilerPathFixture(ctx);
    await new SiteBuildStage().run(ctx);
    assert.ok(ctx.distDir, "astro check + astro build produced dist");
    distDir = ctx.distDir;
    html = readFileSync(join(distDir, "index.html"), "utf-8");
  },
  { timeout: 900_000 },
);

after(() => {
  if (ctx) cleanupContext(ctx);
});

/** The `<img>` tag that shows a placement's published file. */
function imageTag(placement: string): string {
  const asset = ctx.resolvedImages?.get(placement);
  assert.ok(asset, placement);
  const tag = html.slice(html.indexOf(`src="/images/${asset.outputFileName}"`));
  return tag.slice(0, tag.indexOf(">"));
}

void test("a REDESIGN_IMPROVE site builds and renders structured copy semantically, in blueprint order", () => {
  // Exactly one H1 — the approved hero heading — and no duplicate hero image.
  assert.equal(count(html, /<h1[\s>]/g), 1);
  assert.match(html, /<h1[^>]*>Fixture Plumbing That Shows Up<\/h1>/);
  for (const placement of CLIENT_IMAGES) {
    const asset = ctx.resolvedImages?.get(placement);
    assert.ok(asset, placement);
    assert.equal(
      occurrences(html, `src="/images/${asset.outputFileName}"`),
      1,
      `${placement} renders exactly once`,
    );
    assert.ok(
      imageTag(placement).includes(`data-image-slot="${placement}"`),
      `${placement} names the slot it fills`,
    );
    // Published bytes equal the client's original bytes.
    assert.equal(
      sha256(readFileSync(join(distDir, "images", asset.outputFileName))),
      sha256(readFileSync(asset.originalPath ?? "")),
    );
  }
  // The inset treatment this presentation uses shows a client photo whole, at its own ratio.
  const css = readdirSync(join(distDir, "_astro"))
    .filter((name) => name.endsWith(".css"))
    .map((name) => readFileSync(join(distDir, "_astro", name), "utf-8"))
    .join("\n");
  assert.match(css, /\.picture img\s*\{[^}]*height:\s*auto/);
  // A rule of every page, that is: a grade the presentation asks for by name has a rule of its own,
  // and this presentation asks for none.
  assert.doesNotMatch(css, /(?:^|[{},])\.picture(-inset)? img\s*\{[^}]*(object-fit|filter)/m);
  assert.doesNotMatch(html, /imagery-(?:mono|duotone)/);
  const logo = ctx.resolvedImages?.get("global:logo");
  assert.ok(logo);
  // The provided logo is the site's home link, unchanged.
  assert.match(
    html,
    new RegExp(
      `<a class="nav-home"[^>]*>\\s*<div[^>]*>\\s*<img src="/images/${logo.outputFileName}"`,
    ),
    "the home link shows the provided logo",
  );
  assert.equal(
    sha256(readFileSync(join(distDir, "images", logo.outputFileName))),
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
  // An internal link to an unpublished route is never rendered, and validation refuses the build.
  assert.doesNotMatch(html, /\/nowhere/);
  assert.deepEqual(routeVisualExpectations(ctx).get("/")?.internal_links?.problems, [
    'internal link "Unpublished page" targets /nowhere, which is not a page of this site',
  ]);

  // A trust section renders its accepted bullets semantically, with no template heading.
  assert.match(html, /<ul[^>]*>\s*<li[^>]*>Licensed<\/li>\s*<li[^>]*>Insured<\/li>\s*<\/ul>/);
  assert.match(html, /<h2[^>]*>Why neighbors trust us<\/h2>/);
  assert.doesNotMatch(html, /The Safe Haven Standard/);

  // The contact section's structured copy renders above the verified form.
  const contact = readFileSync(join(distDir, "contact", "index.html"), "utf-8");
  assert.match(contact, /data-section-id="form"/);
  assert.match(contact, /<h1[^>]*>Contact us<\/h1>\s*<p[^>]*>Tell us what you need\.<\/p>/);
  assert.ok(contact.indexOf("Tell us what you need.") < contact.indexOf("<form"));
  assert.ok(contact.includes(`<form method="post" action="${LEAD_FORM}"`));
  assert.equal(count(contact, /<h1[\s>]/g), 1);
});

void test("an approved quote renders as a quotation with its attribution (open gap M5-MIG-G04)", {
  todo: "M5-MIG-G04: the compiler shell knows paragraph, steps and bullets blocks only; this fixture rewrites the accepted quote as a paragraph before realization, and an unrewritten one is not shown at all (wb-build-contract-tests). Owner: L6 seam (content projection) + L3 shell templates.",
}, () => {
  assert.match(
    html,
    /<blockquote[^>]*>\s*<p[^>]*>They fixed it the same day\.<\/p>\s*<footer[^>]*><cite[^>]*>A\. Customer<\/cite><\/footer>\s*<\/blockquote>/,
  );
});

void test("internal links render as related pages (M5-MIG-G05)", () => {
  const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
  assert.match(main, /href="\/contact"[^>]*>Contact our team<\/a>/);
});

void test("a services section links each published service (open gap M5-MIG-G05)", {
  todo: "M5-MIG-G05: the shell renders no service-card grid. Owner: L3 shell templates.",
}, () => {
  const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
  assert.equal(count(main, /href="\/services\/drains"[^>]*>Drain Services<\/a>/g), 1);
});

void test("a client photo is marked protected, so no treatment crops or filters it (open gap M5-MIG-G11)", {
  todo: "M5-MIG-G11: Image.astro renders every delivered picture alike, and the full-bleed treatment crops it (object-fit: cover) whether or not the client supplied it. Owner: L3 shell templates.",
}, () => {
  for (const placement of CLIENT_IMAGES)
    assert.ok(imageTag(placement).includes('data-asset-source="provided"'), placement);
});
