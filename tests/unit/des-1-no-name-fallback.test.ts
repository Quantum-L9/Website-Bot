// L9_META: layer=test, role=template_fallback_chains, status=active, version=1.0.0
//
// Audit #387 (AUD2-D1, AUD2-F2): a heading or label in the template fell back
// to the business name (CtaBanner, so the rendered-site checker reported
// heading-equals-business-name) or to the section's component name
// (DiagramSection, EditorialSection: internal-label-visible). The rule this
// file enforces over every template component: no `??` or `||` fallback chain
// ends in the business name, the component name, or a label derived from the
// component name. A sentence that only mentions the business ("Email
// Acme Plumbing", "Contact Acme Plumbing") is a template phrase, not a
// fallback to the name, and stays allowed. Human-phrased section defaults
// ("Areas we serve") are template copy, covered by wb2a-template-self-check.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const COMPONENTS = "astro_template/src/components";

function astroFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return astroFiles(path);
    return path.endsWith(".astro") ? [path] : [];
  });
}

/** Every operand that follows a `??` or `||` in a component's source. */
export function fallbackOperands(source: string): string[] {
  return [
    ...source.matchAll(
      /(?:\?\?|\|\|)\s*([A-Za-z_$][\w$?.]*(?:\([^)]*\))?)(?![\w$?.(])(?!\s*[=!]==?)/g,
    ),
  ].map((match) => match[1] ?? "");
}

/** Whether an operand is the business name, the component name, or a label derived from it. */
export function forbiddenFallback(operand: string, nameLabels: Set<string>): boolean {
  return (
    /(^|\.)businessName$/.test(operand) ||
    operand === "name" ||
    /^name\??\.(replace|replaceAll)\(/.test(operand) ||
    nameLabels.has(operand)
  );
}

/** Local constants assigned from the component name (`const label = name.replaceAll(...)`). */
function nameDerivedLocals(source: string): Set<string> {
  return new Set(
    [...source.matchAll(/const\s+(\w+)\s*=\s*name\b/g)].map((match) => match[1] ?? ""),
  );
}

void test("the scan sees the fallback shapes the audit found", () => {
  const labels = new Set(["label"]);
  const ops = (source: string) =>
    fallbackOperands(source).filter((op) => forbiddenFallback(op, labels));
  assert.deepEqual(ops("const h = a ?? b ?? siteConfig.businessName;"), [
    "siteConfig.businessName",
  ]);
  assert.deepEqual(ops("x = paragraphs[0] || cta?.label || siteConfig.businessName"), [
    "siteConfig.businessName",
  ]);
  assert.deepEqual(ops("{structured.heading ?? structured.eyebrow ?? label}"), ["label"]);
  assert.deepEqual(ops('{heading ?? name.replaceAll("_", " ")}'), ['name.replaceAll("_", " ")']);
  // A phrase that names the business, and a human-phrased default, are not fallbacks to a name.
  // (Source text: the placeholder is built so it is not a template string here.)
  assert.deepEqual(ops(`h = a || \`Contact ${"$"}{siteConfig.businessName}\``), []);
  assert.deepEqual(ops('{structured.heading ?? "Areas we serve"}'), []);
  // A comparison is not a fallback.
  assert.deepEqual(ops('name === "hero" || name === "gallery"'), []);
});

void test("no template component falls back to the business name or a component name", () => {
  let chains = 0;
  const offenders: string[] = [];
  for (const file of astroFiles(COMPONENTS)) {
    const source = readFileSync(file, "utf-8");
    const labels = nameDerivedLocals(source);
    for (const operand of fallbackOperands(source)) {
      chains += 1;
      if (forbiddenFallback(operand, labels)) offenders.push(`${file}: ${operand}`);
    }
  }
  assert.ok(chains >= 20, `scanned ${chains} fallback operands`);
  assert.deepEqual(offenders, []);
});

void test("the CTA band and hero render a heading or eyebrow only from authored copy", () => {
  const band = readFileSync(join(COMPONENTS, "sections/CtaBanner.astro"), "utf-8");
  assert.match(band, /\{heading && <h2>\{heading\}<\/h2>\}/);
  const heading = /const heading =[^;]*;/.exec(band)?.[0] ?? "";
  assert.ok(heading, "CtaBanner declares its heading");
  assert.doesNotMatch(heading, /label|businessName/, heading);
  const hero = readFileSync(join(COMPONENTS, "sections/Hero.astro"), "utf-8");
  assert.match(hero, /\{eyebrow && <div class="eyebrow">\{eyebrow\}<\/div>\}/);
});
