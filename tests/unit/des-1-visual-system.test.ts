// L9_META: layer=test, role=visual_system_contract, status=active, version=1.0.0
//
// DES-1 (operator decision D16): template and design-system changes for every
// client, pinned at the source. Rendered behaviour is covered by the local
// integration suites (wb-glue-01, wb-design-system-rendered) and the gallery.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(`astro_template/src/${path}`, "utf-8");
const css = read("styles/global.css");

void test("page-landmark width applies only to the page's own header, main and footer", () => {
  // A bare `header, footer, main` rule shrank every section <header> by 2rem
  // and indented editorial headings 16px from the content edge.
  assert.doesNotMatch(css, /^header, footer, main \{/m);
  assert.match(css, /^body > :is\(header, footer, main\) \{/m);
});

void test("one hero system: the statement hero is not a primary-coloured block", () => {
  const statement = css.slice(css.indexOf('.hero[data-variant="statement"]'));
  const firstRule = statement.slice(0, statement.indexOf("}"));
  assert.doesNotMatch(firstRule, /background: var\(--color-primary\)/);
  assert.match(
    css,
    /\.hero::before \{[^}]*background: var\(--hero-wash\), var\(--color-background\)/,
  );
  const hero = read("components/sections/Hero.astro");
  assert.match(hero, /class="hero__lead"/);
  assert.match(hero, /class="hero__body"/);
});

void test("a single diagram block renders as a callout, never a numbered list of one", () => {
  const diagram = read("components/sections/DiagramSection.astro");
  assert.match(diagram, /structured\.blocks\.length === 1/);
  const single = diagram.slice(
    diagram.indexOf("diagram--single"),
    diagram.indexOf(") : structured ? ("),
  );
  assert.doesNotMatch(single, /diagram__marker|padStart/);
});

void test("FAQ answers are visible and questions are headings", () => {
  const faq = read("components/sections/Faq.astro");
  assert.doesNotMatch(faq, /<details|<summary/);
  assert.match(faq, /<h3 class="faq__question">\{item\.question\}<\/h3>/);
  assert.match(faq, /<p class="faq__answer">\{item\.answer\}<\/p>/);
});

void test("the header shows the company name beside the logo", () => {
  const layout = read("layouts/BaseLayout.astro");
  assert.match(layout, /<span class="site-logo__name">\{siteConfig\.businessName\}<\/span>/);
});

void test("footer groups are never headed by a route key over one link", () => {
  const layout = read("layouts/BaseLayout.astro");
  assert.match(layout, /if \(items\.length === 1\) \{\s*topLevel\.push/);
  assert.match(layout, /indexPage\?\.title/);
});

void test("nothing in the template is specific to one client", () => {
  for (const path of [
    "styles/global.css",
    "layouts/BaseLayout.astro",
    "components/sections/Hero.astro",
    "components/sections/DiagramSection.astro",
    "components/sections/EditorialSection.astro",
    "components/sections/Faq.astro",
  ])
    assert.doesNotMatch(read(path), /quantum|(?<!WB-)QAP|revops|#a56bfa/i, path);
});

void test("the conceptual illustration caption keeps its honest label, styled as a caption", () => {
  const rule = css.slice(css.indexOf(".hero__illustration-label {"));
  const body = rule.slice(0, rule.indexOf("}"));
  assert.doesNotMatch(body, /text-transform: uppercase/);
  assert.match(read("lib/conceptualIllustrations.ts"), /"Conceptual illustration"/);
});
