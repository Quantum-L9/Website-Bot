// L9_META: layer=test, role=design_system_rendered, status=active, version=1.0.0
//
// Design system v2, rendered for real: the fixture redesign site is realized
// by the pinned compiler, type-checked and built with astro, then opened in
// Chromium. It proves, in the browser rather than in CSS text:
//   1. the chosen fonts actually load (self-hosted, no CDN, not a fallback);
//   2. the actions and the heading of the hero and the CTA band are legible;
//   3. at 390px the header is one row with an accessible menu toggle (native
//      disclosure: expanded state exposed, focus kept, no JavaScript) instead
//      of a nav wrapped into a column;
//   4. the footer lists every route once, with no heading repeating a link.
// What the retired assembler's shell also gave and this shell does not is a
// todo witness naming its open gap: the ghost phone button (M5-MIG-G09), 44px
// menu targets and Escape-to-close (M5-MIG-G06), the related-pages row
// (M5-MIG-G05).
// The palette deliberately uses a light primary where white text fails WCAG AA,
// the case that broke button contrast before. Requires the Playwright chromium
// binary; its absence fails this test, never skips it.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright";
import type { BuildContext } from "../../../src/pipeline/BuildContext.js";
import {
  deriveContrastTokens,
  deriveDesignSystem,
  normalizeDesignTokens,
} from "../../../src/stages/DesignIntelligenceStage.js";
import { RenderedSiteValidationStage } from "../../../src/stages/RenderedSiteValidationStage.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import { StaticDistServer } from "../../../src/validation/rendered-site.js";
import { realizeCompilerPathFixture } from "../../helpers/compilerPathFixture.js";
import { redesignContext } from "../../helpers/redesignAssemblyFixture.js";
import { cleanupContext } from "../../helpers/siteFactoryFixture.js";

// Synthetic test palette (not a client's): a light amber primary where white
// fails AA, so the design system must derive a dark on-primary foreground.
const PALETTE = {
  primary: "#f2b134",
  secondary: "#1d2a35",
  accent: "#2a6f97",
  background: "#fbfaf7",
  text: "#1b1f24",
};
// Reserved fictional number range; a test fixture value, not contact data.
const FIXTURE_PHONE = "(555) 010-0199";

let ctx: BuildContext;
let browser: Browser;
let server: { baseUrl: string; close: () => Promise<void> };

before(
  async () => {
    ctx = await redesignContext({
      provided: [
        { id: "brand-logo", intendedPlacement: "global:logo" },
        { id: "storefront", intendedPlacement: "/:hero" },
        { id: "repair-van", intendedPlacement: "/:service#repairs" },
      ],
    });
    ctx.domainSpec.seo_contract = { ...ctx.domainSpec.seo_contract, phone: FIXTURE_PHONE };
    const tokens = normalizeDesignTokens(PALETTE, { heading: "Space Grotesk", body: "Inter" });
    ctx.designTokens = {
      ...tokens,
      ...deriveDesignSystem(["bold", "confident"]),
      ...deriveContrastTokens(tokens),
    };
    await realizeCompilerPathFixture(ctx);
    await new SiteBuildStage().run(ctx);
    assert.ok(ctx.distDir, "astro check + astro build produced dist");
    // The site must still pass the real rendered-site gate (no off-screen or
    // obstructed CTA, no clipped heading, no broken image) at both viewports.
    await new RenderedSiteValidationStage().run(ctx);
    server = await new StaticDistServer().start(ctx.distDir);
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
  },
  { timeout: 900_000 },
);

after(async () => {
  await browser?.close();
  await server?.close();
  if (ctx) cleanupContext(ctx);
});

async function open(width: number, route = "/"): Promise<{ page: Page; fonts: string[] }> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const fonts: string[] = [];
  page.on("response", (response) => {
    if (response.url().endsWith(".woff2")) fonts.push(`${response.status()} ${response.url()}`);
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    assert.equal(url.origin, server.baseUrl, `off-origin request: ${request.url()}`);
  });
  await page.goto(`${server.baseUrl}${route}`, { waitUntil: "load" });
  await page.evaluate("document.fonts.ready.then(() => true)");
  return { page, fonts };
}

/** WCAG contrast of two computed rgb()/rgba() colours (alpha ignored: both must be opaque). */
const CONTRAST = `(fg, bg) => {
  const lum = (value) => {
    const [r, g, b] = value.match(/[\\d.]+/g).slice(0, 3).map(Number).map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [lum(fg), lum(bg)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}`;

void test("the chosen heading and body fonts load from the site itself, not a fallback", async () => {
  for (const width of [1440, 390]) {
    const { page, fonts } = await open(width);
    const state = (await page.evaluate(`({
      heading: getComputedStyle(document.querySelector("h1")).fontFamily,
      body: getComputedStyle(document.body).fontFamily,
      loaded: [...document.fonts]
        .filter((face) => face.status === "loaded")
        .map((face) => face.family.replace(/["']/g, "")),
      grotesk: document.fonts.check("700 40px 'Space Grotesk'"),
      inter: document.fonts.check("400 16px Inter"),
    })`)) as { heading: string; body: string; loaded: string[]; grotesk: boolean; inter: boolean };
    assert.match(state.heading, /^["']?Space Grotesk/, `h1 font-family at ${width}px`);
    assert.match(state.body, /^["']?Inter/, `body font-family at ${width}px`);
    assert.ok(state.loaded.includes("Space Grotesk"), `Space Grotesk loaded: ${state.loaded}`);
    assert.ok(state.loaded.includes("Inter"), `Inter loaded: ${state.loaded}`);
    assert.ok(state.grotesk && state.inter, "document.fonts reports both faces available");
    assert.ok(
      fonts.some((entry) => /^200 .*\/fonts\/space-grotesk-latin-wght\.woff2$/.test(entry)),
      `font served by the site: ${fonts.join(", ")}`,
    );
    await page.close();
  }
});

interface Legibility {
  fg: string;
  bg: string;
  ratio: number;
}

/** Contrast of an element's text on its own fill, else on the nearest filled ancestor. */
async function legibility(page: Page, selector: string): Promise<Legibility | null> {
  return (await page.evaluate(`(() => {
    const contrast = ${CONTRAST};
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const filled = (color) => color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent";
    let surface = element;
    while (surface.parentElement && !filled(getComputedStyle(surface).backgroundColor))
      surface = surface.parentElement;
    const fg = getComputedStyle(element).color;
    const bg = getComputedStyle(surface).backgroundColor;
    return { fg, bg, ratio: contrast(fg, bg) };
  })()`)) as Legibility | null;
}

void test("the hero's and the closing band's actions and heading are legible", async () => {
  const { page } = await open(1440);
  const hero = "main .section.intent-introduce";
  const band = "main .section.intent-invite";
  for (const selector of [
    `${hero} .action-primary`,
    `${hero} .action-secondary`,
    `${band} .action-primary`,
    `${band} h2`,
  ]) {
    const pair = await legibility(page, selector);
    assert.ok(pair, `${selector} rendered`);
    assert.ok(
      pair.ratio >= 4.5,
      `${selector}: ${pair.fg} on ${pair.bg} is ${pair.ratio.toFixed(2)}:1`,
    );
  }
  await page.close();
});

void test("the ghost phone button is legible on the primary CTA band and on the page (open gap M5-MIG-G09)", {
  todo: "M5-MIG-G09: with a verified form the business phone is rendered only inside the lead form, not as the secondary action of the hero or the CTA band. Owner: L3 shell templates.",
}, async () => {
  const { page } = await open(1440);
  for (const intent of ["introduce", "invite"]) {
    const pair = await legibility(page, `main .section.intent-${intent} a[href^="tel:"]`);
    assert.ok(pair, `the ${intent} section renders the phone as a secondary action`);
    assert.ok(pair.ratio >= 4.5, `${intent}: ${pair.fg} on ${pair.bg}`);
  }
  await page.close();
});

const MENU = ".nav-narrow summary";
const menuOpen = (page: Page) => page.evaluate(`document.querySelector(".nav-narrow").open`);

void test("at 390px the header is one row with an accessible menu toggle", async () => {
  const { page } = await open(390);
  const header = (await page.evaluate(`({
    height: document.querySelector("nav.site-nav").getBoundingClientRect().height,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    navDisplay: getComputedStyle(document.querySelector(".nav-routes")).display,
  })`)) as { height: number; overflow: number; navDisplay: string };
  assert.ok(header.height <= 72, `header bar is a single row (${header.height}px)`);
  assert.ok(header.overflow <= 0, `no horizontal scroll (${header.overflow}px)`);
  assert.equal(header.navDisplay, "none", "the nav is collapsed behind the toggle");
  const toggle = page.locator(MENU);
  assert.ok(await toggle.isVisible(), "menu toggle is visible");
  assert.equal(await toggle.evaluate((element) => element.tagName), "SUMMARY");
  // The browser exposes the disclosure state to assistive technology (read from
  // Chromium's own accessibility tree, which is what screen readers consume).
  const cdp = await page.context().newCDPSession(page);
  const expanded = async (): Promise<boolean | undefined> => {
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
      nodes: Array<{
        role?: { value?: string };
        name?: { value?: string };
        properties?: Array<{ name: string; value: { value?: unknown } }>;
      }>;
    };
    const menu = nodes.find(
      (node) => node.role?.value === "DisclosureTriangle" && node.name?.value === "Menu",
    );
    const state = menu?.properties?.find((property) => property.name === "expanded");
    return state?.value.value as boolean | undefined;
  };
  assert.equal(await expanded(), false, "collapsed state is exposed");
  // Keyboard: focus and Enter open it, links are on screen, Enter closes it and focus stays put.
  await toggle.focus();
  await page.keyboard.press("Enter");
  assert.equal(await menuOpen(page), true);
  assert.equal(await expanded(), true, "expanded state is exposed");
  const links = (await page.evaluate(`(() => {
    const toggle = document.querySelector(${JSON.stringify(MENU)}).getBoundingClientRect();
    return [...document.querySelectorAll(".nav-narrow a")].map((link) => {
      const rect = link.getBoundingClientRect();
      return { left: rect.left, right: rect.right, below: rect.top - toggle.bottom, shown: rect.width > 0 };
    });
  })()`)) as Array<{ left: number; right: number; below: number; shown: boolean }>;
  assert.equal(links.length, ctx.domainSpec.routes.length, "the menu lists every route");
  for (const link of links)
    assert.ok(
      link.shown && link.left >= 0 && link.right <= 390 && link.below >= 0,
      `link on screen below the toggle ${JSON.stringify(link)}`,
    );
  await page.keyboard.press("Enter");
  assert.equal(await menuOpen(page), false);
  assert.equal(await expanded(), false, "collapsed again");
  assert.equal(await page.evaluate("document.activeElement.tagName"), "SUMMARY", "focus is kept");
  // No client JavaScript is involved.
  assert.equal(
    await page.evaluate(
      `document.querySelectorAll("script:not([type='application/ld+json'])").length`,
    ),
    0,
  );
  await page.close();
});

void test("at 390px every menu link is a 44px touch target (open gap M5-MIG-G06)", {
  todo: "M5-MIG-G06: the compiler shell's menu links are 20px tall at 390px. Owner: L3 shell stylesheet (templates/sce-gdr-02/src/styles/global.css.template).",
}, async () => {
  const { page } = await open(390);
  await page.locator(MENU).click();
  const heights = (await page.evaluate(
    `[...document.querySelectorAll(".nav-narrow a")].map((link) => link.getBoundingClientRect().height)`,
  )) as number[];
  assert.ok(heights.length > 0, "nav has links");
  for (const height of heights) assert.ok(height >= 44, `touch target ${height}px`);
  await page.close();
});

void test("Escape closes the open menu and returns focus to its toggle (open gap M5-MIG-G06)", {
  todo: "M5-MIG-G06: the compiler shell's menu is a <details> element, which Escape does not close. Owner: L3 shell layout.",
}, async () => {
  const { page } = await open(390);
  await page.locator(MENU).focus();
  await page.keyboard.press("Enter");
  assert.equal(await menuOpen(page), true);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  assert.equal(await menuOpen(page), false, "Escape closes the menu");
  assert.equal(await page.evaluate("document.activeElement.tagName"), "SUMMARY");
  await page.close();
});

void test("at 1440px the nav is inline and the toggle is not shown", async () => {
  const { page } = await open(1440);
  assert.equal(await page.locator(".nav-narrow").isVisible(), false);
  assert.ok(await page.locator(".nav-routes a").first().isVisible());
  const overflow = (await page.evaluate(
    "document.documentElement.scrollWidth - window.innerWidth",
  )) as number;
  assert.ok(overflow <= 0, `no horizontal scroll (${overflow}px)`);
  await page.close();
});

void test("related pages render as a labelled link row, not a stray bulleted list (open gap M5-MIG-G05)", {
  todo: "M5-MIG-G05: the shell renders no internal_links of the content package, so a page has no related-pages row. Owner: L3 shell templates.",
}, async () => {
  for (const width of [1440, 390]) {
    const { page } = await open(width);
    const related = (await page.evaluate(`(() => {
      const link = [...document.querySelectorAll("main nav a")].find(
        (a) => a.textContent.trim() === "Contact our team",
      );
      const nav = link?.closest("nav");
      if (!nav) return null;
      const list = nav.querySelector("ul");
      return {
        label: nav.getAttribute("aria-label") ?? "",
        listStyle: list ? getComputedStyle(list).listStyleType : "none",
        links: [...nav.querySelectorAll("a")].map((a) => {
          const rect = a.getBoundingClientRect();
          return { left: rect.left, right: rect.right, height: rect.height };
        }),
      };
    })()`)) as {
      label: string;
      listStyle: string;
      links: Array<{ left: number; right: number; height: number }>;
    } | null;
    assert.ok(related, `the fixture home route renders its related pages at ${width}px`);
    assert.match(related.label, /Related pages/, "the row carries a label");
    assert.equal(related.listStyle, "none", "no bullets");
    for (const link of related.links) {
      assert.ok(link.height >= 44, `touch target ${link.height}px`);
      assert.ok(link.left >= 0 && link.right <= width, `link on screen at ${width}px`);
    }
    await page.close();
  }
});

void test("the footer lists every route once, unlabelled and unbulleted", async () => {
  const { page } = await open(1440);
  const footer = (await page.evaluate(`(() => {
    const list = document.querySelector("footer .footer-routes");
    return {
      headings: document.querySelectorAll("footer h2, footer h3").length,
      listStyle: getComputedStyle(list).listStyleType,
      links: [...list.querySelectorAll("a")].map((link) => link.textContent.trim()),
    };
  })()`)) as { headings: number; listStyle: string; links: string[] };
  assert.equal(footer.headings, 0, "no group heading, so none can repeat its only link");
  assert.equal(footer.listStyle, "none");
  assert.deepEqual(
    footer.links,
    ctx.domainSpec.routes.map((route) => route.title),
  );
  await page.close();
});
