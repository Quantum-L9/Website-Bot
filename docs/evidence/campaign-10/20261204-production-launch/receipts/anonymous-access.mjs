// Anonymous public-site verification: a fresh browser context per viewport,
// with no cookies, no auth and no Vercel session.
// Usage: [CHROMIUM_PATH=…] node anonymous-access.mjs <base-url> > anonymous-access.json
import { chromium } from "playwright";

const base = process.argv[2];
const routes = ["/", "/crm-transformation/", "/revops/", "/how-it-works/", "/contact/"];
const viewports = [
  { name: "desktop", opts: { viewport: { width: 1440, height: 900 } } },
  {
    name: "mobile",
    opts: {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    },
  },
];

function inspectPage() {
  const anchors = [...document.querySelectorAll("a")];
  return {
    title: document.title,
    h1: document.querySelectorAll("h1").length,
    canonical: document.querySelector("link[rel=canonical]")?.href || null,
    metaRobots: document.querySelector("meta[name=robots]")?.content || null,
    logos: document.querySelectorAll('img[src*="global-logo"]').length,
    scenes: document.querySelectorAll("[data-qap-scene]").length,
    vercelLogin: /vercel\.com\/login|Log in to Vercel/i.test(document.body.innerText),
    getAi: anchors
      .filter((a) => a.textContent.includes("Get AI Here"))
      .map((a) => a.getAttribute("href")),
    mailto: [...document.querySelectorAll('a[href^="mailto:"]')].map((a) => a.getAttribute("href")),
  };
}

function sceneState() {
  const nodes = document.querySelectorAll(
    "[data-qap-scene] [data-active], [data-qap-scene][data-stage], [data-step][data-active]",
  );
  const states = [...nodes].map((e) => `${e.dataset.active}|${e.dataset.stage || ""}`);
  return `${states.join(",")}#${document.documentElement.style.getPropertyValue("--sp")}`;
}

async function scrollThrough(page) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 400) {
    // Sequential by design: each wheel step must land before the next.
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(60);
  }
  await page.waitForLoadState("networkidle");
}

async function checkRoute(page, route) {
  const resp = await page.goto(base + route, { waitUntil: "networkidle" });
  const info = await page.evaluate(inspectPage);
  const before = await page.evaluate(sceneState);
  await scrollThrough(page);
  const after = await page.evaluate(sceneState);
  const logoOk = await page.evaluate(() =>
    [...document.querySelectorAll('img[src*="global-logo"]')].every(
      (i) => i.complete && i.naturalWidth > 0,
    ),
  );
  const scroll = info.scenes
    ? { changed: before !== after, before: before.slice(0, 80), after: after.slice(0, 80) }
    : null;
  return { status: resp.status(), finalUrl: page.url(), ...info, logoOk, scroll };
}

async function clickNav(page, mobile, route) {
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  const summary = page.locator(".dock-menu summary");
  if (mobile && (await summary.count()) && (await summary.isVisible())) {
    await summary.click();
  }
  try {
    await page.locator(`nav.dock a[href="${route}"]:visible`).first().click({ timeout: 4000 });
    await page.waitForURL(`**${route}`, { timeout: 8000 });
    return true;
  } catch (error) {
    return String(error).split("\n")[0];
  }
}

async function runViewport(browser, viewport, out) {
  const ctx = await browser.newContext(viewport.opts);
  const page = await ctx.newPage();
  const errors = [];
  const failed = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`));
  const mobile = viewport.name === "mobile";
  for (const route of routes) {
    out.routes[`${viewport.name} ${route}`] = await checkRoute(page, route);
  }
  for (const route of routes.slice(1)) {
    out.nav[`${viewport.name} ${route}`] = await clickNav(page, mobile, route);
  }
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.locator("a:visible", { hasText: "Get AI Here" }).first().click();
  await page.waitForLoadState("networkidle");
  out.ctas[viewport.name] = page.url();
  out[`${viewport.name} consoleErrors`] = errors;
  out[`${viewport.name} failedResponses`] = failed;
  await ctx.close();
}

// CHROMIUM_PATH: optional browser binary when the pinned Playwright build's
// own Chromium is not installed.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const out = { base, routes: {}, nav: {}, ctas: {} };
try {
  for (const viewport of viewports) {
    await runViewport(browser, viewport, out);
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(out, null, 1));
