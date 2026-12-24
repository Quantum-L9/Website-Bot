// L9_META: layer=test, role=c11_stable_capture, status=active, version=1.0.0
//
// The evidence pictures' capture wrapper in a real browser. It is not in c11-evidence-determinism,
// because the evidence scope of the test runner picks files by that word and runs without a browser.
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import sharp from "sharp";
import { type LaunchableBrowserType, stabilizeCapture } from "../../scripts/c11/evidence.js";

void test("a stable capture paints the largest image first, and leaves the page as it was", async () => {
  const restore = stabilizeCapture(chromium as unknown as LaunchableBrowserType);
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    const picture = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#7c4dff" },
    })
      .png()
      .toBuffer();
    // The policy of a compiled site: no inline style may be needed to hold an image back.
    await page.route("http://site.test/**", (route) =>
      route.request().url().endsWith(".png")
        ? route.fulfill({ contentType: "image/png", body: picture })
        : route.fulfill({
            contentType: "text/html",
            headers: { "content-security-policy": "default-src 'self'; style-src 'self'" },
            body: `<!doctype html><img id="small" src="/mark.png" width="20" height="20">
              <img id="large" src="/mark.png" width="200" height="200">`,
          }),
    );
    await page.addInitScript(`
      window.seen = [];
      const note = (image) => window.seen.push(image.id + " " + getComputedStyle(image).visibility);
      new MutationObserver((changes) => {
        for (const { target } of changes) if (target.hasAttribute("data-capture-shown")) note(target);
      }).observe(document, { subtree: true, attributeFilter: ["data-capture-shown"] });
      document.addEventListener("DOMContentLoaded", () => [...document.images].forEach(note));
    `);
    const response = await page.goto("http://site.test/");
    assert.equal(response?.status(), 200);
    const read = await page.evaluate(`({
      seen: window.seen,
      sheets: document.adoptedStyleSheets.length,
      left: document.querySelectorAll("[data-capture-shown]").length,
      shown: [...document.images].map((image) => getComputedStyle(image).visibility),
    })`);
    assert.deepEqual(read, {
      seen: ["small hidden", "large hidden", "large visible", "small visible"],
      sheets: 0,
      left: 0,
      shown: ["visible", "visible"],
    });
  } finally {
    await browser.close();
    restore();
  }
});
