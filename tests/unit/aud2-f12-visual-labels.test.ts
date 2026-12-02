// L9_META: layer=test, role=rendered_visual_evidence_labels, status=active, version=1.0.0
//
// Issue #387 AUD2-F12(b): the browser function behind the rendered-site
// visual facts is a template literal, so its `/\s+/g` reached the browser as
// `/s+/g` and replaced every "s" in the outside_viewport, clipped_headings and
// obstructed_ctas evidence labels with a space ("Our services" became
// "Our  ervice "). Verdicts were unaffected; the evidence was garbled. This
// runs the real expression in Chromium.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { type Browser, chromium } from "playwright";
import { PAGE_VISUAL_FACTS_EXPRESSION } from "../../src/validation/rendered-site.js";

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser?.close();
});

const PAGE = `<!doctype html><html><body style="margin:0">
<main>
  <h2 style="width:80px;white-space:nowrap;overflow:hidden">Our   business
     services</h2>
  <a class="btn" href="#" style="position:absolute;left:-500px;top:10px">Sales
     process   steps</a>
  <a class="btn" href="#" style="position:absolute;left:10px;top:200px">Discuss solutions</a>
  <div style="position:absolute;left:0;top:190px;width:400px;height:60px;background:#fff"></div>
</main>
</body></html>`;

void test("evidence labels collapse whitespace and keep every letter s", async () => {
  const context = await browser.newContext({ viewport: { width: 400, height: 600 } });
  try {
    const page = await context.newPage();
    await page.setContent(PAGE);
    const facts = (await page.evaluate(PAGE_VISUAL_FACTS_EXPRESSION)) as {
      outside_viewport: string[];
      clipped_headings: string[];
      obstructed_ctas: string[];
    };
    assert.deepEqual(facts.outside_viewport, ['a "Sales process steps"']);
    assert.deepEqual(facts.clipped_headings, ['h2 "Our business services"']);
    assert.deepEqual(facts.obstructed_ctas, ['a "Discuss solutions"']);
  } finally {
    await context.close();
  }
});
