// Campaign 8 WB-2a item 3 (RC3): the template does not fail its own
// rendered-site checker. Source-level guards over astro_template; the
// rendered behaviour is proven by the checker suites and the replay build.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const COMPONENTS = "astro_template/src/components";

function astroFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return astroFiles(path);
    return entry.name.endsWith(".astro") ? [path] : [];
  });
}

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
