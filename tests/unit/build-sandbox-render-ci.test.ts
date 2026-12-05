// L9_META: layer=test, role=build_sandbox_render_ci_guard, status=active, version=1.0.0
//
// The rendered checks of generated CSS (build-sandbox-render-audit-406 and the
// CSP browser test) skip when no Chromium can launch. A CI job that ran them
// without a browser would report coverage it never had, so in CI this test
// launches Chromium the same way and fails when it cannot.
import assert from "node:assert/strict";
import test from "node:test";

void test("CI runs the rendered boundary checks with a launchable Chromium", async (t) => {
  if (process.env.CI !== "true") return t.skip("not CI: the rendered checks may skip locally");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
    await page.setContent("<p>rendered</p>");
    assert.equal(await page.textContent("p"), "rendered");
  } finally {
    await browser.close();
  }
});
