// Anonymous (fresh context, no cookies/auth) public-site verification.
const { chromium } = require("playwright");
const base = process.argv[2],
  hostMap = process.argv[3] || "";
const routes = ["/", "/crm-transformation/", "/revops/", "/how-it-works/", "/contact/"];
(async () => {
  const args = hostMap ? [`--host-resolver-rules=${hostMap}`] : [];
  const browser = await chromium.launch({ args });
  const out = { base, routes: {}, nav: {}, ctas: {} };
  for (const [vp, opts] of [
    ["desktop", { viewport: { width: 1440, height: 900 } }],
    ["mobile", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
  ]) {
    const ctx = await browser.newContext({ ...opts, ignoreHTTPSErrors: !!hostMap });
    const page = await ctx.newPage();
    const errs = [],
      bad = [];
    page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
    page.on("pageerror", (e) => errs.push(String(e)));
    page.on("response", (r) => r.status() >= 400 && bad.push(r.status() + " " + r.url()));
    for (const r of routes) {
      const resp = await page.goto(base + r, { waitUntil: "networkidle" });
      const info = await page.evaluate(() => ({
        title: document.title,
        h1: document.querySelectorAll("h1").length,
        canonical: document.querySelector("link[rel=canonical]")?.href || null,
        metaRobots: document.querySelector("meta[name=robots]")?.content || null,
        logoOk: [...document.querySelectorAll('img[src*="global-logo"]')].every(
          (i) => i.complete && i.naturalWidth > 0,
        ),
        logos: document.querySelectorAll('img[src*="global-logo"]').length,
        scenes: document.querySelectorAll("[data-qap-scene]").length,
        vercelLogin: /vercel\.com\/login|Log in to Vercel/i.test(document.body.innerText),
        getAi: [...document.querySelectorAll("a")]
          .filter((a) => /Get AI Here/.test(a.textContent))
          .map((a) => a.getAttribute("href")),
        mailto: [...document.querySelectorAll('a[href^="mailto:"]')].map((a) =>
          a.getAttribute("href"),
        ),
      }));
      let scroll = null;
      if (info.scenes) {
        const snap = () =>
          page.evaluate(
            () =>
              [
                ...document.querySelectorAll(
                  "[data-qap-scene] [data-active], [data-qap-scene][data-stage], [data-step][data-active]",
                ),
              ]
                .map(
                  (e) => e.getAttribute("data-active") + "|" + (e.getAttribute("data-stage") || ""),
                )
                .join(",") +
              "#" +
              document.documentElement.style.getPropertyValue("--sp"),
          );
        const a = await snap();
        const h = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0; y < h; y += 400) {
          await page.mouse.wheel(0, 400);
          await page.waitForTimeout(60);
        }
        const b = await snap();
        scroll = { changed: a !== b, before: a.slice(0, 80), after: b.slice(0, 80) };
      }
      out.routes[vp + " " + r] = { status: resp.status(), finalUrl: page.url(), ...info, scroll };
    }
    // navigation: click each nav link from home
    await page.goto(base + "/", { waitUntil: "networkidle" });
    for (const r of routes.slice(1)) {
      if (vp === "mobile") {
        const s = page.locator(".dock-menu summary");
        if ((await s.count()) && (await s.isVisible())) await s.click();
      }
      const link = page.locator(`nav.dock a[href="${r}"]:visible`).first();
      let ok = false;
      try {
        await link.click({ timeout: 4000 });
        await page.waitForURL("**" + r, { timeout: 8000 });
        ok = true;
      } catch (e) {
        ok = String(e).split("\n")[0];
      }
      out.nav[vp + " " + r] = ok;
      await page.goto(base + "/", { waitUntil: "networkidle" });
    }
    // CTA click
    const cta = page.locator("a:visible", { hasText: "Get AI Here" }).first();
    await cta.click();
    await page.waitForLoadState("networkidle");
    out.ctas[vp] = page.url();
    out[vp + " consoleErrors"] = errs;
    out[vp + " failedResponses"] = bad;
    await page.screenshot({ path: `${__dirname}/${vp}-${hostMap ? "www" : "vercel"}.png` });
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(out, null, 1));
})();
