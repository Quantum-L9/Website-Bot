// L9_META: layer=test, role=c11_built_design, status=active, version=1.0.0
//
// The recorded brand design (Quantum AI Partners v1, dark) and the light challenger (v3), built from
// their committed trees and measured in a browser at six sizes. Each assertion is a defect a visitor
// saw: a button that only loads its own page again, sections 25rem apart, a first section on another
// column than the rest, headings of one rank in two faces, a rule touching the answer above it, a
// brand nobody can read, a list of names under the drawing that already carries them, and a
// navigation whose last entries stood outside the screen.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { type Browser, chromium } from "playwright";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { siteExpectations } from "../../src/campaigns/site-expectations.js";
import { measurePageAcceptance } from "../../src/validation/page-acceptance.js";
import { measureLayout, measurePageLayout } from "../../src/validation/rendered-layout/probe.js";
import { StaticDistServer } from "../../src/validation/rendered-site.js";

const ROOT = process.cwd();
const NAME = "Quantum AI Partners";
const ROUTES = ["/", "/crm-transformation/", "/revops/", "/how-it-works/", "/contact/"];
const VIEWPORTS = [
  { name: "phone-small", width: 320, height: 568 },
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "laptop", width: 1024, height: 768 },
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone-sideways", width: 844, height: 390 },
];

/** What one rendered page looks like, in the units a visitor sees. Source text for the page. */
const FACTS = `(() => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY }; };
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 0;
  const all = (selector, root = document) => [...root.querySelectorAll(selector)].filter(shown);
  const face = (el) => { const s = getComputedStyle(el); return [el.tagName, s.fontFamily, s.fontWeight, s.fontSize].join(" "); };
  const start = (el) => { const range = document.createRange(); range.selectNodeContents(el); return Math.min(...[...range.getClientRects()].map((r) => r.left)); };
  const nav = document.querySelector(".site-nav");
  const footer = document.querySelector(".site-footer");
  const sections = all("main > section");
  return {
    rem,
    screen: innerWidth,
    grounds: all(".ground-atmospheric, .ground-bloom").map((el) => getComputedStyle(el).backgroundImage),
    nav: { box: box(nav), children: [...nav.children].filter(shown).map(box) },
    name: all(".nav-name").map((el) => el.textContent.trim()),
    // Where the heading of every start-aligned section begins, except where a spine moves it in.
    starts: sections.filter((s) => s.matches(".align-start:not(.layout-spine)")).map((s) => Math.round(start(s.querySelector("h1, h2")))),
    footer: { centred: footer.matches(".align-center"), children: [...footer.children].filter(shown).map((el) => { const items = el.matches("ul") ? all("a", el) : [el.querySelector("a, img") ?? el]; const range = document.createRange(); range.selectNodeContents(items[0]); const first = items[0].tagName === "IMG" ? items[0].closest(".mark").getBoundingClientRect().left : range.getBoundingClientRect().left; return Math.round(first); }) },
    pairs: all(".layout-pair .section-body").map((s) => all(".content-unit > .heading", s).map((el) => ({ face: face(el), top: Math.round(box(el).top) }))),
    units: sections.map((s) => all(".content-unit > .heading", s).map(face)),
    // The step from one unit, or a quotation, to what stands under it.
    steps: all("main .content-unit + .content-unit, main .pull-quote + .block").flatMap((el) => {
      const above = el.previousElementSibling, a = box(above), b = box(el);
      return Math.abs(a.left - b.left) > 1 ? [] : [Math.min(...all("*", el).concat(el.children.length ? [] : [el]).map((n) => box(n).top)) - Math.max(a.top, ...all("*", above).concat(above.children.length ? [] : [above]).map((n) => box(n).bottom))];
    }),
    faqs: all(".faq + .faq").map((el) => box(el).top - Math.max(...all("*", el.previousElementSibling).map((n) => box(n).bottom))),
    drawings: all(".figure-illustration").map((el) => {
      const names = [...el.querySelectorAll("svg text")].map((t) => t.textContent.trim());
      const words = [...el.querySelectorAll("*")].flatMap((n) => [...n.childNodes].filter((c) => c.nodeType === 3 && shown(n)).map((c) => c.textContent.trim().toLowerCase()));
      return names.map((name) => words.filter((word) => word === name.toLowerCase()).length);
    }),
    marks: all("main > section:first-child .mark img").length,
  };
})()`;

interface Facts {
  rem: number;
  screen: number;
  grounds: string[];
  nav: { box: Box; children: Box[] };
  name: string[];
  starts: number[];
  footer: { centred: boolean; children: number[] };
  pairs: { face: string; top: number }[][];
  units: string[][];
  steps: number[];
  faqs: number[];
  drawings: number[][];
  marks: number;
}
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Whether the first section is a scene that fills the screen: only then may it leave space below. */
const fillsScreen = (site: string, route: string): boolean =>
  site === "quantumaipartners_com.v1" && route === "/";

async function checkPages(browser: Browser, site: string, baseUrl: string): Promise<void> {
  for (const { width, height } of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width, height } });
    for (const route of ROUTES) {
      const at = `${site} ${route} at ${width}x${height}`;
      await page.goto(`${baseUrl}${route}`, { waitUntil: "load" });
      const { bands } = await measurePageLayout(page);
      await page.evaluate("window.scrollTo(0, 0)");
      const facts = (await page.evaluate(FACTS)) as Facts;

      // One rhythm: 6 to 9rem of space between sections on a desktop, 3.5 to 5rem on a phone.
      const [least, most] = width >= 1440 ? [6, 9.2] : width < 768 ? [3.4, 5.2] : [3.4, 8];
      for (const section of new Set(bands.map((band) => band.section))) {
        if (section === 0 || (section === 1 && fillsScreen(site, route))) continue;
        const top = Math.min(...bands.filter((b) => b.section === section).map((b) => b.top));
        const above = bands.filter((b) => b.section === section - 1).map((b) => b.bottom);
        const gap = (top - Math.max(...above)) / facts.rem;
        assert.ok(gap >= least && gap <= most, `${at}: ${gap.toFixed(1)}rem before ${section + 1}`);
      }

      // The navigation, its name and its action stand on the screen; the name can be read.
      for (const child of facts.nav.children)
        assert.ok(
          child.left >= facts.nav.box.left - 1 &&
            child.right <= facts.nav.box.right + 1 &&
            child.right <= facts.screen + 1,
          `${at}: a navigation entry ends at ${child.right}`,
        );
      if (width > 832) assert.deepEqual(facts.name, [NAME], `${at}: the name beside the mark`);

      assert.ok(
        facts.grounds.every((image) => image.includes("radial-gradient")),
        `${at}: a ground is painted flat`,
      );
      assert.ok(new Set(facts.starts).size <= 1, `${at}: headings start at ${facts.starts}`);
      if (!facts.footer.centred)
        assert.ok(
          new Set(facts.footer.children).size === 1,
          `${at}: the footer starts at ${facts.footer.children}`,
        );
      for (const pair of facts.pairs) {
        assert.equal(new Set(pair.map(({ face }) => face)).size, 1, `${at}: a pair in two faces`);
        // A label over the pair does not push its first unit out of line (v1 staggers one by design).
        if (width >= 1024 && route === "/how-it-works/")
          assert.equal(new Set(pair.map(({ top }) => top)).size, 1, `${at}: a pair out of line`);
      }
      for (const faces of facts.units)
        assert.ok(new Set(faces.slice(1)).size <= 1, `${at}: ${faces.join(" | ")}`);
      for (const step of facts.steps)
        assert.ok(step >= 1.4 * facts.rem, `${at}: ${step} px between two units`);
      for (const space of facts.faqs)
        assert.ok(space >= 0.9 * facts.rem, `${at}: ${space} px between an answer and the rule`);
      for (const names of facts.drawings)
        assert.ok(
          names.length > 0 && names.every((count) => count === 1),
          `${at}: names shown ${names} times`,
        );
      if (site === "quantumaipartners_com.v3" && route === "/")
        assert.equal(facts.marks, 0, `${at}: the home page repeats the logo the header shows`);
    }
    await page.close();
  }
}

for (const site of ["quantumaipartners_com.v1", "quantumaipartners_com.v3"])
  test(`${site}, built: a visitor finds none of the defects it was sent back for`, {
    timeout: 900_000,
  }, async () => {
    const work = mkdtempSync(join(tmpdir(), "c11-design-"));
    const browser = await chromium.launch();
    try {
      const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
        join(ROOT, "realized/sce-gdr-02", site),
        join(work, "site"),
      );
      assert.ok("dist" in built, JSON.stringify(built));
      const { dist } = built as { dist: string };
      const served = await new StaticDistServer().start(dist);
      try {
        await checkPages(browser, site, served.baseUrl);
      } finally {
        // The browser first: the server waits for every connection a page still holds.
        await browser.close();
        await served.close();
      }
      const layout = await measureLayout({ dist, businessName: NAME, viewports: VIEWPORTS });
      assert.deepEqual(layout.errors, []);
      assert.deepEqual(
        layout.findings.map((f) => `${f.viewport} ${f.route} ${f.check}: ${f.detail}`),
        [],
      );
      const { acceptance } = siteExpectations(
        ROOT,
        `semantic/sce-gdr-02/${site}.compile-request.yaml`,
      );
      const accepted = await measurePageAcceptance({
        dist,
        expectation: acceptance,
        viewports: VIEWPORTS,
      });
      assert.deepEqual(accepted.errors, []);
      assert.deepEqual(
        accepted.rows
          .filter((row) => row.status !== "PASS")
          .map((row) => `${row.viewport} ${row.route} ${row.check}: ${row.detail}`),
        [],
      );
    } finally {
      await browser.close();
      rmSync(work, { recursive: true, force: true });
    }
  });
