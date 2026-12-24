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
import { type Browser, chromium, type Page } from "playwright";
import sharp from "sharp";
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
    // From the words of one entry to the rule of the next: a disclosure question carries its space as
    // its own padding, so that all of it can be pressed, and is measured by its words.
    faqs: all(".faq + .faq").map((el) => box(el).top - Math.max(...all("*", el.previousElementSibling).map((n) => { if (!n.matches("summary")) return box(n).bottom; const words = document.createRange(); words.selectNodeContents(n); return words.getBoundingClientRect().bottom + scrollY; }))),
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

/** The bar fixed over the page, and the element the keyboard is on. Source text for the page. */
const FOCUS = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const nav = document.querySelector(".site-nav");
  // Read from what is painted on top at the element's corners and middle: a skip link shown over the
  // bar is not under it.
  const over = !nav.contains(el) && [...el.getClientRects()].some((r) => [[0.02, 0.05], [0.98, 0.05], [0.5, 0.5], [0.02, 0.95], [0.98, 0.95]].some(([x, y]) => nav.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height * y))));
  const inside = [...el.getClientRects()].some((r) => r.bottom > 0 && r.top < innerHeight);
  return { name: el.tagName + " " + el.textContent.trim().slice(0, 40), over, inside, last: el === [...document.querySelectorAll("a[href], summary, iframe, input, select, textarea, button")].filter((n) => n.checkVisibility({ visibilityProperty: true }) && n.getClientRects().length).at(-1) };
})()`;

/**
 * Tabs from the top of the page to its last link and back: nothing it reaches is under the bar, whose
 * menu is `open` or closed all the way. Moving through the bar itself never moves the page.
 */
async function checkFocus(page: Page, where: string, open: boolean): Promise<void> {
  const at = `${where}, the menu ${open ? "open" : "closed"}`;
  await page.evaluate(`document.activeElement.blur(); window.scrollTo(0, 0)`);
  if (open) {
    const stands = `Math.round(document.querySelector(".site-footer").getBoundingClientRect().top)`;
    await page.evaluate(
      `window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) / 2)`,
    );
    await page.focus(".nav-narrow summary");
    await page.keyboard.press("Enter");
    const before = (await page.evaluate(stands)) as number;
    for (let entry = 0; entry < 3; entry++) await page.keyboard.press("Tab");
    const moved = Math.abs(((await page.evaluate(stands)) as number) - before);
    assert.ok(moved <= 1, `${at}: the page moved ${moved} px from entry to entry`);
    assert.ok(await page.evaluate(`document.activeElement.closest(".nav-narrow") !== null`), at);
    await page.focus(".skip-link");
    await page.evaluate("window.scrollTo(0, 0)");
  }
  for (let step = 0; step < 80; step++) {
    await page.keyboard.press("Tab");
    const focus = (await page.evaluate(FOCUS)) as {
      name: string;
      over: boolean;
      inside: boolean;
      last: boolean;
    } | null;
    assert.ok(focus, `${at}: focus left the page at step ${step}`);
    assert.ok(focus.inside && !focus.over, `${at}: "${focus.name}" is under the fixed bar`);
    if (focus.last) {
      // Back up: going up, what is reached comes in under a bar at the top instead.
      for (let back = 0; back < step; back++) {
        await page.keyboard.press("Shift+Tab");
        const above = (await page.evaluate(FOCUS)) as { name: string; over: boolean } | null;
        assert.ok(above && !above.over, `${at}: "${above?.name}" is under the fixed bar, going up`);
      }
      return;
    }
  }
  assert.fail(`${at}: the last link was never reached`);
}

/**
 * From a dock's upper edge down nothing of the page shows, so no line of it is cut in half; and at the
 * end of the page the footer's last line stands clear above the dock.
 */
async function checkDock(page: Page, at: string): Promise<void> {
  const edge = (await page.evaluate(
    `(() => { window.scrollTo(0, 0); const nav = document.querySelector(".nav-low-dock"); return nav ? nav.getBoundingClientRect().top : null; })()`,
  )) as number | null;
  if (edge === null) return;
  const { width, height } = page.viewportSize() as { width: number; height: number };
  const clip = { x: 0, y: Math.floor(edge), width, height: height - Math.floor(edge) };
  const strip = async () =>
    sharp(await page.screenshot({ clip, animations: "disabled" }))
      .removeAlpha()
      .raw()
      .toBuffer();
  const shown = await strip();
  await page.evaluate(`document.querySelector("main").style.visibility = "hidden"`);
  const without = await strip();
  await page.evaluate(`document.querySelector("main").style.visibility = ""`);
  const seen = shown.reduce(
    (most, value, i) => Math.max(most, Math.abs(value - (without[i] ?? 0))),
    0,
  );
  assert.ok(seen <= 6, `${at}: the page shows through at the dock (${seen} of 255)`);
  const [last, top] = (await page.evaluate(
    `(() => { window.scrollTo(0, document.documentElement.scrollHeight); const rects = [...document.querySelectorAll(".site-footer *")].map((el) => el.getBoundingClientRect().bottom); return [Math.max(...rects), document.querySelector(".nav-low-dock").getBoundingClientRect().top]; })()`,
  )) as [number, number];
  assert.ok(last <= top, `${at}: the footer ends ${Math.round(last - top)} px under the dock`);
}

async function checkPages(browser: Browser, site: string, baseUrl: string): Promise<void> {
  for (const { width, height } of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width, height } });
    for (const route of ROUTES) {
      const at = `${site} ${route} at ${width}x${height}`;
      // The rhythm is that of the page at rest: a section below the screen is moved until it arrives.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`${baseUrl}${route}`, { waitUntil: "load" });
      const { bands } = await measurePageLayout(page);
      await page.emulateMedia({ reducedMotion: "no-preference" });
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
      await checkDock(page, at);
      await checkFocus(page, at, false);
      if (await page.isVisible(".nav-narrow summary")) await checkFocus(page, at, true);
      if (site === "quantumaipartners_com.v3" && route === "/")
        assert.equal(facts.marks, 0, `${at}: the home page repeats the logo the header shows`);
    }
    await page.close();
  }
}

test("content nobody can see is reported: covered, off the screen, cut by its box or without a size", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.setContent(`<body style="margin:0"><nav style="position:fixed;top:0;height:60px;width:100%;background:#fff">Bar</nav><main>
      <p style="height:1200px;margin:0">Plain words</p>
      <p style="margin:0">Words under a picture</p>
      <div style="position:relative;height:80px;margin-top:-60px;background:#ccc"></div>
      <p style="margin:0;padding-left:760px;white-space:nowrap">Words past the edge</p>
      <div style="overflow-x:auto;width:200px;white-space:nowrap"><span style="padding-left:900px">Words that scroll into view</span></div>
      <figure class="figure" style="width:0;height:0"></figure>
      <svg width="200" height="100"><foreignObject width="60" height="20"><div style="white-space:nowrap">A name too long</div></foreignObject><foreignObject y="40" width="200" height="40"><div>A name</div></foreignObject></svg>
      <a href="#x" style="position:absolute;left:-900px">Skip</a>
      <span style="position:absolute;width:1px;height:1px;overflow:hidden">For a screen reader</span>
      </main></body>`);
    const { lost = [] } = await measurePageLayout(page);
    assert.deepEqual(
      lost.map(({ text, reason }) => [text, reason]),
      [
        ["", "collapsed"],
        ["Words under a picture", "covered"],
        ["Words past the edge", "off_screen"],
        ["A name too long", "cut"],
      ],
    );
  } finally {
    await browser.close();
  }
});

test("the words of a fixed bar are not under what scrolls beneath it, and are under what does not", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const covered = async (level: number) => {
      await page.setContent(`<body style="margin:0">
        <nav style="position:fixed;top:300px;left:0;z-index:6">The bar's own words</nav>
        <main><section style="height:1200px;padding-top:200px">
          <div style="position:sticky;top:0;z-index:${level};height:300px;width:400px">What travels</div>
        </section></main></body>`);
      const model = await measurePageLayout(page);
      const bar = model.textBoxes.findIndex((box) => box.text.includes("own words"));
      return model.overlays?.map((overlay) => !overlay.ownText.includes(bar));
    };
    assert.deepEqual(await covered(1), [false]);
    assert.deepEqual(await covered(9), [true]);
  } finally {
    await browser.close();
  }
});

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
