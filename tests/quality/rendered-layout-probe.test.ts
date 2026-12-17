// L9_META: layer=test, role=rendered_layout_probe, status=active, version=1.0.0
//
// The rendered-layout probe measured in real headless Chromium. Each page holds one defect
// the Campaign 11 review found by eye, or the near-miss that must not be reported. The
// closed-disclosure page is the regression for Campaign 12's first real QAP run: a link
// inside a closed <details> was measured as visible text, so a decoration "crossed" copy no
// visitor could see, and a candidate was rejected for a legibility regression it did not
// have.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { RenderedLayoutReport } from "../../src/validation/rendered-layout/checks.js";
import { measureLayout } from "../../src/validation/rendered-layout/probe.js";

const STYLE = `body{margin:0;font-family:system-ui} main{position:relative} section{position:relative;padding:20px}
.rule{position:absolute;left:0;right:0;top:58px;border-top:2px solid #888}`;

const PAGES: Record<string, string> = {
  // A visible paragraph struck by a decorative rule: reported.
  strike: `<section><div class="rule" aria-hidden="true"></div><p style="margin-top:30px">Visible copy the rule crosses.</p></section>`,
  // The same rule over a link inside a closed disclosure: never reported.
  closed: `<section><div class="rule" aria-hidden="true"></div><details><summary style="font-size:4px">m</summary><p style="margin-top:30px"><a href="/">Hidden link</a></p></details></section>`,
  // A navigation label wider than its box: reported.
  truncated: `<section><nav><a href="/" style="display:inline-block;width:60px;overflow:hidden;white-space:nowrap">A very long navigation label</a></nav></section>`,
  // A heading family with no @font-face: reported (body, headings and statements are read).
  // Positioned content lying on copy it does not hold: reported.
  overlay: `<section><div style="position:absolute;top:10px;left:10px;background:#fff">A positioned badge</div><p style="margin:0">Copy under the badge.</p></section>`,
  // A fixed bar over copy at rest, and a clear absolute badge: neither is reported.
  fixed: `<section style="height:160px"><div style="position:fixed;top:0;left:0;right:0;background:#fff">A fixed bar</div><p style="margin:0">Copy at the top.</p><div style="position:absolute;top:100px;left:10px">A clear badge</div></section>`,
  font: `<section><h2 style="font-family:'Nonexistent Sans', sans-serif">A heading in a font that never ships</h2></section>`,
};

const work = mkdtempSync(join(tmpdir(), "wb-layout-probe-"));
let report: RenderedLayoutReport;

test.before(async () => {
  const page = (body: string) =>
    `<!doctype html><html lang="en"><head><title>t</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
  writeFileSync(join(work, "index.html"), page("<section><p>Home</p></section>"));
  for (const [name, body] of Object.entries(PAGES)) {
    mkdirSync(join(work, name), { recursive: true });
    writeFileSync(join(work, name, "index.html"), page(body));
  }
  report = await measureLayout({
    dist: work,
    businessName: "Example Co",
    routes: ["/", ...Object.keys(PAGES).map((name) => `/${name}`)],
    viewports: [{ name: "desktop", width: 1280, height: 800 }],
  });
});

test.after(() => rmSync(work, { recursive: true, force: true }));

const on = (route: string, check: string) =>
  report.findings.filter((finding) => finding.route === route && finding.check === check);

void test("the probe ran every route without error", () => {
  assert.deepEqual(report.errors, []);
  assert.notEqual(report.status, "NOT_RUN");
});

void test("decorative-over-text: a rule across visible copy is reported", () => {
  assert.equal(on("/strike", "decorative-over-text").length, 1);
});

void test("decorative-over-text: copy inside a closed disclosure is not visible and is never reported", () => {
  assert.deepEqual(on("/closed", "decorative-over-text"), []);
});

void test("label-truncated: a navigation label wider than its box is reported", () => {
  assert.equal(on("/truncated", "label-truncated").length, 1);
});

void test("font-not-shipped: a named family no @font-face supplies is reported once", () => {
  const fonts = report.findings.filter((finding) => finding.check === "font-not-shipped");
  assert.equal(fonts.length, 1);
  assert.match(fonts[0]?.detail ?? "", /Nonexistent Sans/);
});

void test("overlay-over-text: positioned content lying on other copy is reported", () => {
  const found = on("/overlay", "overlay-over-text");
  assert.equal(found.length, 1);
  assert.match(found[0]?.detail ?? "", /absolute .* covers "Copy under the badge\."/);
});

void test("overlay-over-text: a fixed bar and a clear positioned badge are never reported", () => {
  assert.deepEqual(on("/fixed", "overlay-over-text"), []);
});
