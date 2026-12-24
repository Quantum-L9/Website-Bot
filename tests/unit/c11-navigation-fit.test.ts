// L9_META: layer=test, role=c11_navigation_fit, status=active, version=1.0.0
//
// A navigation stays on the screen whatever a client puts in it. The estimate that decides from which
// screen on the routes show in one row used to fall back to its widest screen when nothing fitted, and
// the action never gave way: eight Spanish entries were 1624 px wide on a 1600 px screen, a 56-letter
// action 2403 px. Each case is the committed test client with other words, built and measured.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { type Browser, chromium, type Page } from "playwright";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { measureLayout } from "../../src/validation/rendered-layout/probe.js";
import { StaticDistServer } from "../../src/validation/rendered-site.js";

const ROOT = process.cwd();
const WIDTHS = [320, 390, 833, 1024, 1440, 1600, 1920];
const SPANISH = [
  "Inicio",
  "Servicios profesionales",
  "Asesoramiento fiscal",
  "Derecho laboral",
  "Nuestro equipo",
  "Preguntas frecuentes",
  "Artículos y noticias",
  "Contacto y ubicación",
];
interface Words {
  name: string;
  routes: string[];
  action: string | null;
}
const CASES: Record<string, Words> = {
  "eight Spanish entries": {
    name: "García y Asociados",
    routes: SPANISH,
    action: "Pida su cita",
  },
  "a long name and a 56-letter action": {
    name: "Consolidated Northwestern Heating and Air Conditioning",
    routes: ["Home", "Services", "Contact"],
    action: "Schedule your complimentary whole-house comfort checkup!",
  },
  "one 32-letter word as the action": {
    name: "Müller Beratung",
    routes: ["Start", "Leistungen", "Kontakt"],
    action: "Versicherungsberatungsanfragen24",
  },
  // The test client has no logo either, so the home link has only the name to show.
  "no logo and no action": {
    name: "García y Asociados",
    routes: ["Inicio", "Servicios", "Contacto"],
    action: null,
  },
};

type SiteData = Record<string, unknown>;
/** Rewrites one JSON constant of the realized site's data module. */
function edit(source: string, name: string, change: (data: SiteData) => void): string {
  const line = new RegExp(`^((?:export )?const ${name}\\b[^=]*= )(.*?)(;?)$`, "m");
  const found = line.exec(source);
  assert.ok(found?.[2], `src/data/site.ts has ${name}`);
  const data = JSON.parse(found[2]) as SiteData;
  change(data);
  return source.replace(line, () => `${found[1]}${JSON.stringify(data)}${found[3]}`);
}

function withWords(source: string, words: Words, placement: string): string {
  let out = edit(source, "specData", (spec) => {
    spec.business_name = words.name;
    const [first] = spec.routes as { slug: string }[];
    spec.routes = words.routes.map((title, index) => ({
      ...first,
      noindex: false,
      slug: index === 0 ? "/" : index === 1 ? "/services" : index === 2 ? "/contact" : `/r${index}`,
      title,
    }));
  });
  out = edit(out, "leadCapture", (lead) => {
    lead.primary_action = words.action && { label: words.action, href: "tel:+15555550100" };
  });
  return edit(out, "presentationData", (presentation) => {
    Object.assign(presentation.navigation as SiteData, { placement });
    Object.assign(presentation.actions as SiteData, { persistent: "navigation" });
    if (!words.action)
      for (const route of presentation.routes as { fold?: string[] }[])
        route.fold = route.fold?.filter((entry) => entry !== "primary_action");
  });
}

interface Bar {
  page: number;
  bar: { left: number; right: number; top: number; bottom: number };
  outside: string[];
  overlapping: string[];
  menu: boolean;
  routes: boolean;
  /** Rows the routes stand in, where they show. */
  rows: number;
  action: string | null;
  /** The width of what the home link shows; null where the bar leaves the link out. */
  home: number | null;
  /** How much of the screen the page keeps clear of the bar for what the keyboard reaches. */
  clear: number;
}
const BAR = `(() => {
  const nav = document.querySelector(".site-nav");
  const box = nav.getBoundingClientRect();
  const shown = [...nav.children].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 0);
  const outside = [...nav.querySelectorAll("a, summary, img")].filter((el) => el.checkVisibility()).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1 || r.left < -1 || r.right > innerWidth + 1); }).map((el) => el.textContent.trim());
  const overlapping = shown.slice(1).filter((el, i) => el.getBoundingClientRect().left < shown[i].getBoundingClientRect().right - 1).map((el) => el.className);
  const cut = [...nav.querySelectorAll("a, summary")].filter((el) => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline").map((el) => "cut: " + el.textContent.trim());
  const visible = (selector) => nav.querySelector(selector).checkVisibility();
  const root = getComputedStyle(document.documentElement);
  const rows = new Set([...nav.querySelectorAll(".nav-routes a")].filter((el) => el.checkVisibility()).map((el) => Math.round(el.getBoundingClientRect().top))).size;
  return { rows, clear: parseFloat(nav.matches(".nav-low-dock") ? root.scrollPaddingBottom : root.scrollPaddingTop), page: document.documentElement.scrollWidth, bar: { left: box.left, right: box.right, top: box.top, bottom: box.bottom }, outside: [...outside, ...cut], overlapping, menu: visible(".nav-narrow"), routes: visible(".nav-routes"), action: nav.querySelector(".action-primary")?.textContent.trim() ?? null, home: visible(".nav-home") ? Math.max(0, ...[...nav.querySelectorAll(".nav-home *")].filter((el) => el.checkVisibility()).map((el) => el.getBoundingClientRect().width)) : null };
})()`;

/** With its menu open: how the button that closes it and each entry the keyboard reaches stand. */
const OPEN = `(() => {
  const el = document.activeElement;
  const r = el.getBoundingClientRect(), s = document.querySelector(".nav-narrow summary").getBoundingClientRect();
  const on = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
  return { entry: el.textContent.trim(), button: s.top >= 0 && s.bottom <= innerHeight, seen: r.top >= 0 && r.bottom <= innerHeight && el.contains(on) };
})()`;
async function checkOpenMenu(page: Page, at: string, routes: string[]): Promise<void> {
  await page.click(".nav-narrow summary");
  for (const entry of routes) {
    await page.keyboard.press("Tab");
    assert.deepEqual(await page.evaluate(OPEN), { entry, button: true, seen: true }, at);
  }
}

async function measure(
  browser: Browser,
  dist: string,
  at: string,
  routes: string[],
): Promise<Map<number, Bar>> {
  const served = await new StaticDistServer().start(dist);
  const bars = new Map<number, Bar>();
  const page = await browser.newPage();
  try {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${served.baseUrl}/`, { waitUntil: "load" });
      bars.set(width, (await page.evaluate(BAR)) as Bar);
    }
    for (const [width, height] of [
      [640, 360],
      [320, 568],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`${served.baseUrl}/`, { waitUntil: "load" });
      await checkOpenMenu(page, `${at}, the menu open on ${width}x${height}`, routes);
    }
  } finally {
    await page.close();
    await served.close();
  }
  return bars;
}

test("no navigation leaves the screen, whatever its words, at any width", {
  timeout: 900_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "c11-navigation-"));
  const browser = await chromium.launch();
  try {
    const site = join(work, "site");
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      join(ROOT, "realized/sce-gdr-02/ci-test-client"),
      site,
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const { dist } = built as { dist: string };
    const project = join(dist, "..");
    const data = join(project, "src/data/site.ts");
    const source = readFileSync(data, "utf8");
    for (const [name, words] of Object.entries(CASES))
      for (const placement of ["top_bar", "low_dock"]) {
        writeFileSync(data, withWords(source, words, placement));
        execFileSync("npx", ["--no-install", "astro", "build"], {
          cwd: project,
          env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" },
          stdio: "pipe",
        });
        for (const [width, bar] of await measure(
          browser,
          dist,
          `${name}, ${placement}`,
          words.routes,
        )) {
          const at = `${name}, ${placement}, ${width} px`;
          assert.ok(bar.home === null || bar.home >= 24, `${at}: a home link ${bar.home} px wide`);
          if (!words.action) assert.notEqual(bar.home, null, `${at}: room for the home link`);
          assert.ok(bar.page <= width, `${at}: the page is ${bar.page} px wide`);
          assert.ok(bar.bar.left >= -1 && bar.bar.right <= width + 1, `${at}: the bar`);
          assert.deepEqual(bar.outside, [], at);
          assert.deepEqual(bar.overlapping, [], at);
          assert.notEqual(bar.menu, bar.routes, `${at}: the menu or the routes, one of them`);
          assert.equal(bar.rows, bar.routes ? 1 : 0, `${at}: routes shown fit in one row`);
          assert.equal(bar.action, words.action, `${at}: the whole action`);
          const taken = placement === "low_dock" ? 900 - bar.bar.top : bar.bar.bottom - bar.bar.top;
          assert.ok(taken <= bar.clear, `${at}: the bar takes ${taken} px, ${bar.clear} are kept`);
        }
        // The same by the check every build runs, for the actions in the page's own content as well.
        const layout = await measureLayout({ dist, businessName: words.name });
        assert.deepEqual(layout.errors, []);
        assert.deepEqual(
          layout.findings.filter((finding) => finding.check.endsWith("-off-screen")),
          [],
          `${name}, ${placement}`,
        );
      }
  } finally {
    await browser.close();
    rmSync(work, { recursive: true, force: true });
  }
});
