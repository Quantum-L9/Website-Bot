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

const mark = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="15" fill="${fill}"/></svg>`)}`;

const LONG_MENU = `<details><summary>Menu</summary><ul>${'<li style="height:60px"><a href="/">Entry</a></li>'.repeat(8)}</ul></details>`;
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
  // A white mark on white, the same mark on a dark ground, and a black mark something covers.
  invisible: `<section><header><img class="logo" alt="Logo" width="40" height="40" src="${mark("#fff")}"></header></section>`,
  visible: `<section style="background:#222"><header><img class="logo" alt="Logo" width="40" height="40" src="${mark("#fff")}"></header></section>`,
  covered: `<section><header style="position:relative"><img class="logo" alt="Logo" width="40" height="40" src="${mark("#000")}"><div style="position:absolute;inset:0;background:#fff"></div></header></section>`,
  // The site's name on the entry home of a route list, and on the brand's own link beside it.
  sitename: `<section><nav><ul><li><a href="/">Example Co</a></li></ul></nav></section>`,
  brandlink: `<section><nav><a href="/">Example Co</a><ul><li><a href="/">Home</a></li></ul></nav></section>`,
  // A bar that fits at 1280 px and at no width under 900, and one that wraps.
  widebar: `<section><nav><a href="/" style="display:inline-block;width:900px">Wide</a></nav></section>`,
  wrapbar: `<section><nav><a href="/" style="display:inline-block;max-width:100%">Narrow</a></nav></section>`,
  // A menu longer than a phone held sideways, open upwards from a bar at the bottom: with a height of
  // its own it scrolls inside the screen, in a bar that scrolls away with the page nothing is lost.
  tallmenu: `<section><nav style="position:fixed;bottom:0">${LONG_MENU}</nav></section>`,
  scrollmenu: `<section><nav style="position:fixed;bottom:0">${LONG_MENU.replace("<ul", '<ul style="max-height:200px;overflow-y:auto;margin:0"')}</nav></section>`,
  staticmenu: `<section><nav>${LONG_MENU}</nav></section>`,
  // A call to action of the page wider than a narrow phone, in a page that hides what runs over.
  wideaction: `<section style="overflow:hidden"><a class="action" href="/" style="display:inline-block;width:380px">Go</a></section>`,
  // Two declared columns with copy in one of them, and in both.
  half: `<section style="display:grid;grid-template-columns:1fr 1fr"><div><p>${"Copy in one column. ".repeat(9)}</p></div></section>`,
  halves: `<section style="display:grid;grid-template-columns:1fr 1fr"><p>${"First column. ".repeat(9)}</p><p>${"Second column. ".repeat(9)}</p></section>`,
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

void test("brand-mark-invisible: read from the rendered pixels, not from the styles", () => {
  assert.equal(on("/invisible", "brand-mark-invisible").length, 1);
  assert.equal(on("/covered", "brand-mark-invisible").length, 1, "something lies over the mark");
  assert.deepEqual(on("/visible", "brand-mark-invisible"), []);
});

void test("half-empty-section: a declared column with nothing in it is reported", () => {
  assert.equal(on("/half", "half-empty-section").length, 1);
  assert.deepEqual(on("/halves", "half-empty-section"), []);
});

void test("nav-label-is-site-name: the entry home of a route list is reported, the brand's own link is not", () => {
  assert.equal(on("/sitename", "nav-label-is-site-name").length, 1);
  assert.deepEqual(on("/brandlink", "nav-label-is-site-name"), []);
});

void test("navigation-off-screen: tried between the viewports, one finding per width it fails at", () => {
  assert.deepEqual(
    on("/widebar", "navigation-off-screen").map((finding) => finding.measurements.width_px),
    [320, 833, 640],
  );
  assert.deepEqual(on("/wrapbar", "navigation-off-screen"), []);
});

void test("navigation-off-screen: a menu is opened, and held to the screen where the bar stays put", () => {
  const [found, ...more] = on("/tallmenu", "navigation-off-screen");
  assert.deepEqual(more, []);
  assert.match(found?.detail ?? "", /^on 640x360 "Menu" stands from -\d+ to -?\d+ px down$/);
  assert.deepEqual(on("/scrollmenu", "navigation-off-screen"), []);
  assert.deepEqual(on("/staticmenu", "navigation-off-screen"), []);
});

void test("action-off-screen: an action of the page's own content wider than the screen is reported", () => {
  assert.deepEqual(
    on("/wideaction", "action-off-screen").map(({ measurements }) => measurements.width_px),
    [320],
  );
  assert.deepEqual(on("/widebar", "action-off-screen"), []);
});
