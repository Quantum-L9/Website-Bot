// L9_META: layer=test, role=c11_visible_defects, status=active, version=1.0.0
//
// Four defects a visitor saw at once on Quantum AI Partners, each measured in a real browser on the
// shell's own stylesheet: a logo its own ground swallowed, sections with an empty or squeezed half,
// copy that speaks of a graph the page did not show, and a phone's first screen half blank.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { parse } from "yaml";
import {
  checkBrandMarkVisible,
  checkHalfEmptySection,
  DEFAULT_LAYOUT_OPTIONS,
} from "../../src/validation/rendered-layout/checks.js";
import { measurePageLayout } from "../../src/validation/rendered-layout/probe.js";

const STYLES = readFileSync("templates/sce-gdr-02/src/styles/global.css.template", "utf8");
const FIGURE = readFileSync(
  "templates/sce-gdr-02/src/components/capabilities/RelationshipGraphIllustration.astro.template",
  "utf8",
);
const SPECS = "semantic/sce-gdr-02/presentation";
const LOGO = `data:image/jpeg;base64,${readFileSync(
  "realized/sce-gdr-02/quantumaipartners_com.v3/public/images/locked-quantum-logo.jpg",
).toString("base64")}`;
const OPTIONS = { ...DEFAULT_LAYOUT_OPTIONS, businessName: "Example" };
const SCREENS = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [844, 390],
] as const;

const LIGHT =
  "--color-ground:#FBF8F3;--color-surface:#F1ECE3;--color-text:#1C1A17;--color-accent:#5B3FA6;--mark-ground:#1C1A17";
const DARK =
  "--color-ground:#050309;--color-surface:#120A1F;--color-text:#F4F0FF;--color-accent:#8B4DFF;--mark-ground:#050309";
const document = (scheme: "light" | "dark", main: string): string =>
  `<html class="scheme-${scheme}" style="--type-base:1.125rem;--type-ratio:1.5;--gutter:2rem;--content-width:54rem;${scheme === "light" ? LIGHT : DARK}"><head><style>${STYLES}</style></head><body><main>${main}</main></body></html>`;

let browser: Browser;
test.before(async () => {
  browser = await chromium.launch();
});
test.after(() => browser.close());

async function onPage<T>(
  [width, height]: readonly [number, number],
  html: string,
  read: (page: Page) => Promise<T>,
): Promise<T> {
  const page = await browser.newPage({ viewport: { width, height } });
  try {
    await page.setContent(html);
    return await read(page);
  } finally {
    await page.close();
  }
}

async function layoutOf(screen: readonly [number, number], html: string) {
  const measured = await onPage(screen, html, measurePageLayout);
  const [width, height] = screen;
  return { ...measured, route: "/", viewport: { name: String(width), width, height } };
}

const COPY =
  "A knowledge graph links accounts, contacts and their relationships so that they can be explored by the people who need them.";
const unit = (id: number, heading = "h3") =>
  `<div class="content-unit"><${heading} class="heading scale-h3">Unit ${id}</${heading}><p class="block">${COPY}</p></div>`;
const FIGURE_BOX = `<figure class="figure framed"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="30" /></svg><figcaption>Caption</figcaption></figure>`;
const section = (layout: string, units: string, figure = "", classes = "") =>
  `<section class="section layout-${layout} align-start measure-narrow ${classes}"><div class="section-body"><div class="copy">${units}</div>${figure}</div></section>`;

test("the locked logo is visible in its aperture on every scheme, at every size it is shown", async () => {
  const mark = (prominence: string) =>
    `<div class="mark mark-${prominence} mark-ground-aperture"><img src="${LOGO}" alt="Example logo"></div>`;
  for (const scheme of ["light", "dark"] as const)
    for (const screen of [SCREENS[1], SCREENS[4]]) {
      const layout = await layoutOf(
        screen,
        document(scheme, ["compact", "seal", "prominent", "monumental"].map(mark).join("")),
      );
      assert.equal(layout.marks.length, 4);
      assert.deepEqual(checkBrandMarkVisible(layout, OPTIONS), [], `${scheme} at ${screen[0]}`);
    }
});

test("the logo's own corners stay inside the round ground, so its wordmark is never cut", async () => {
  const inside = await onPage(
    SCREENS[4],
    document(
      "light",
      `<div class="mark mark-compact mark-ground-aperture"><img src="${LOGO}" alt="Example logo"></div>`,
    ),
    (page) =>
      page.evaluate(`(async () => {
        await document.images[0].decode();
        const img = document.images[0].getBoundingClientRect();
        const disc = document.querySelector(".mark").getBoundingClientRect();
        return Math.hypot(img.width / 2, img.height / 2) - disc.width / 2;
      })()`) as Promise<number>,
  );
  assert.ok(inside <= 0.5, `a corner reaches ${inside} px past the disc`);
});

test("a pair or a sequence fills its columns on a wide screen and is one column on a phone", async () => {
  const actions = `<div class="actions"><a class="action action-secondary" href="/">More</a></div>`;
  const cases: Record<string, string> = {
    "sequence of two": section("sequence", unit(1, "h2") + unit(2)),
    "sequence of two with an action": section("sequence", unit(1, "h2") + unit(2) + actions),
    "sequence of three": section("sequence", unit(1, "h2") + unit(2) + unit(3)),
    "sequence of three that opens a page": section(
      "sequence",
      unit(1, "h1") + unit(2) + unit(3),
      "",
      "fold",
    ),
    "sequence of one": section("sequence", unit(1, "h2")),
    "sequence with a figure": section("sequence", unit(1, "h2") + unit(2), FIGURE_BOX),
    "pair of two": section("pair", unit(1, "h2") + unit(2)),
    "pair with a figure": section("pair", unit(1, "h2"), FIGURE_BOX),
  };
  for (const [name, html] of Object.entries(cases))
    for (const screen of SCREENS)
      for (const width of ["54rem", "80rem"]) {
        const page = document("light", html).replace("54rem", width);
        const layout = await layoutOf(screen, page);
        assert.ok(layout.columns?.[0]?.running.length, `${name}: running text was measured`);
        assert.deepEqual(
          checkHalfEmptySection(layout, OPTIONS).map((finding) => finding.detail),
          [],
          `${name} at ${screen.join("x")}, content ${width}`,
        );
      }
});

test("two units stand side by side on a desktop, and never narrower than 18rem", async () => {
  const lefts = (screen: readonly [number, number], units: string) =>
    onPage(screen, document("light", section("sequence", units)), (page) =>
      page.evaluate(
        `[...document.querySelectorAll(".content-unit")].map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; })`,
      ),
    ) as Promise<[number, number][]>;
  const two = await lefts(SCREENS[4], unit(1) + unit(2));
  assert.notEqual(two[0]?.[0], two[1]?.[0], "side by side");
  for (const [, width] of two) assert.ok(width >= 288, `${width} px`);
  // Of three, the first takes its own row and the other two stand beside each other.
  const three = await lefts(SCREENS[4], unit(1) + unit(2) + unit(3));
  assert.equal(three[0]?.[0], three[1]?.[0]);
  assert.notEqual(three[1]?.[0], three[2]?.[0]);
  const phone = await lefts(SCREENS[1], unit(1) + unit(2) + unit(3));
  assert.equal(new Set(phone.map(([left]) => left)).size, 1, "one column on a phone");
});

test("a first section of words alone ends with its words, and the next one shows", async () => {
  const opening = (mark: string) =>
    `<section class="section fold layout-stack">${mark}<div class="section-body"><div class="copy"><div class="content-unit"><h1 class="heading scale-display">How It Works</h1><p class="block" data-fold-entry="lede">${COPY}</p></div></div></div></section><section class="section"><h2 class="heading scale-h2" id="next">Next</h2></section>`;
  const nextTop = (screen: readonly [number, number], mark = "") =>
    onPage(screen, document("light", opening(mark)), (page) =>
      page.evaluate(`document.getElementById("next").getBoundingClientRect().bottom`),
    ) as Promise<number>;
  const hidden = `<div class="mark mark-seal mark-narrow-hidden mark-ground-aperture"><img src="${LOGO}" alt="Example logo"></div>`;
  for (const screen of [SCREENS[0], SCREENS[1], SCREENS[2]]) {
    assert.ok((await nextTop(screen)) <= screen[1], `without a mark at ${screen.join("x")}`);
    assert.ok((await nextTop(screen, hidden)) <= screen[1], `hidden mark at ${screen.join("x")}`);
  }
  // A mark declared hidden on narrow screens is hidden there, and only there.
  for (const [screen, marks] of [
    [SCREENS[1], 0],
    [SCREENS[4], 1],
  ] as const)
    assert.equal((await layoutOf(screen, document("light", opening(hidden)))).marks.length, marks);
  // On a wide screen too; only a mark that is the scene itself takes the whole screen.
  assert.ok((await nextTop(SCREENS[4])) <= SCREENS[4][1]);
  const scene = hidden
    .replace("mark-narrow-hidden", "mark-narrow-above")
    .replace("mark-seal", "mark-monumental");
  for (const screen of [SCREENS[1], SCREENS[4]])
    assert.ok((await nextTop(screen, scene)) > screen[1], `the scene at ${screen.join("x")}`);
});

interface Spec {
  routes: {
    route: string;
    sections: {
      content: string[];
      image?: object;
      figure?: { kind: string; states?: string[] };
    }[];
  }[];
}
const spec = (name: string): Spec => parse(readFileSync(join(SPECS, name), "utf8")) as Spec;

test("a page whose approved copy speaks of a graph shown on it shows one", () => {
  const content = JSON.parse(
    readFileSync("fixtures/replay-qap/seo-bot/04-structured-content.json", "utf8"),
  ) as { payload: { routes: { path: string; sections: { blocks: { text?: string }[] }[] }[] } };
  const says = content.payload.routes
    .filter(({ sections }) =>
      sections.some(({ blocks }) =>
        blocks.some(({ text }) => /\bgraph shown (here|below|on this page)\b/i.test(text ?? "")),
      ),
    )
    .map(({ path }) => path);
  assert.deepEqual(says, ["/how-it-works"]);
  const names = readdirSync(SPECS).filter((name) => /^quantum.*\.presentation\.yaml$/.test(name));
  assert.equal(names.length, 3);
  for (const name of names)
    for (const route of spec(name).routes.filter(({ route }) => says.includes(route)))
      assert.ok(
        route.sections.some(({ figure }) => figure?.kind === "illustration"),
        `${name} ${route.route} shows no graph`,
      );
});

test("no line of a relationship graph runs through the name of a node", () => {
  const ring = /const node = \(index: number\) => (\{[\s\S]*?\n\});/.exec(FIGURE)?.[1];
  const labelY = /<text x=\{at\.x\} y=\{([^}]+)\}/.exec(FIGURE)?.[1];
  assert.ok(ring && labelY, "the capability places its nodes and names as this test reads them");
  const place = new Function("index", "count", ring.replace(/^\{|\}$/g, "")) as (
    index: number,
    count: number,
  ) => { x: number; y: number };
  const nameY = new Function("at", `return ${labelY}`) as (at: { x: number; y: number }) => number;
  const figures = readdirSync(SPECS)
    .filter((name) => name.endsWith(".presentation.yaml"))
    .flatMap((name) => spec(name).routes.flatMap(({ sections }) => sections))
    .flatMap(({ figure }) => (figure?.kind === "illustration" ? [figure.states ?? []] : []));
  assert.ok(figures.some((states) => states.length === 3));
  for (const states of figures) {
    const nodes = states.map((_, index) => place(index, states.length));
    for (const [index, state] of states.entries()) {
      const at = nodes[index] as { x: number; y: number };
      // global.css: 4 px type, about half an em per letter, centred on its baseline.
      const half = state.length * 1;
      const [top, bottom] = [nameY(at) - 3, nameY(at)];
      assert.ok(top >= 0 && bottom <= 100, `${state} leaves the drawing`);
      for (const [other, from] of nodes.entries()) {
        const to = nodes[(other + 1) % nodes.length] as { x: number; y: number };
        for (let step = 0; step <= 200; step++) {
          const x = from.x + ((to.x - from.x) * step) / 200;
          const y = from.y + ((to.y - from.y) * step) / 200;
          assert.ok(
            !(Math.abs(x - at.x) < half && y > top && y < bottom),
            `${states.join("/")}: a line runs through "${state}"`,
          );
        }
      }
    }
  }
});
