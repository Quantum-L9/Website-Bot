// Campaign 8 WB-2a item 3 (RC3): the template does not fail its own
// rendered-site checker. Source-level guards over astro_template; the
// rendered behaviour is proven by the checker suites and the replay build.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  DEFAULT_INTERNAL_LABELS,
  normalizeText,
} from "../../src/validation/site-quality/checks.js";

const COMPONENTS = "astro_template/src/components";

function astroFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return astroFiles(path);
    return entry.name.endsWith(".astro") ? [path] : [];
  });
}

/** Literal fallback headings: `?? "Text"` inside an <h2>. */
function fallbackHeadings(source: string): string[] {
  return [...source.matchAll(/<h2[^>]*>\{[^}]*\?\?\s*"([^"]+)"\}<\/h2>/g)].map(
    (match) => match[1] ?? "",
  );
}

void test("no section's fallback heading is an internal component label", () => {
  const internal = new Set(DEFAULT_INTERNAL_LABELS.map(normalizeText));
  const found: string[] = [];
  for (const file of astroFiles(COMPONENTS)) {
    for (const heading of fallbackHeadings(readFileSync(file, "utf-8"))) {
      found.push(heading);
      assert.ok(
        !internal.has(normalizeText(heading)),
        `${file} falls back to the internal label ${JSON.stringify(heading)}`,
      );
    }
  }
  assert.ok(found.includes("Areas we serve"), "ServiceArea fallback heading is checked");
});

void test("static template sentences are marked template-owned copy", () => {
  for (const file of astroFiles(COMPONENTS)) {
    const source = readFileSync(file, "utf-8");
    for (const match of source.matchAll(/<p([^>]*)>([A-Z][^{<]{30,})<\/p>/g)) {
      assert.match(
        match[1] ?? "",
        /data-wb-template-copy/,
        `${file}: static sentence ${JSON.stringify(match[2])} is not marked data-wb-template-copy`,
      );
    }
  }
});

void test("EditorialSection never prints the component name as an eyebrow", () => {
  const source = readFileSync(join(COMPONENTS, "sections/EditorialSection.astro"), "utf-8");
  for (const line of source.split("\n").filter((value) => value.includes("editorial__eyebrow")))
    if (/<(?:p|div)\b/.test(line))
      assert.doesNotMatch(line, /\blabel\b/, `eyebrow prints the component name: ${line.trim()}`);
});
