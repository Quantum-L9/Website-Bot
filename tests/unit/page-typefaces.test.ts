// L9_META: layer=test, role=page_typefaces, status=active, version=1.0.0
//
// A page is photographed and measured only once its own typefaces have arrived (rendered-site.ts):
// with `font-display: swap` a slow runner otherwise records the fallback face. Needs a browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { SETTLE_IMAGES_EXPRESSION } from "../../src/validation/rendered-site.js";

const WEB_FONT =
  "realized/sce-gdr-02/quantumaipartners_com.v1/public/fonts/space-grotesk-latin-wght.woff2";

void test("a page is read in its own typeface, however late the file arrives", async () => {
  const font = readFileSync(join(process.cwd(), WEB_FONT));
  const page = `<style>@font-face{font-family:Late;src:url(/late.woff2);font-display:swap}
    p{font:40px Late,monospace;width:max-content}</style><p>Start the Conversation</p>`;
  const server = createServer((request, response) => {
    if (request.url !== "/late.woff2")
      return void response.setHeader("content-type", "text/html").end(page);
    setTimeout(() => response.setHeader("access-control-allow-origin", "*").end(font), 700);
  });
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const tab = await browser.newPage();
    const { port } = server.address() as AddressInfo;
    await tab.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded" });
    await tab.evaluate(SETTLE_IMAGES_EXPRESSION);
    assert.equal(await tab.evaluate("document.fonts.check('40px Late')"), true);
  } finally {
    await browser.close();
    server.close();
  }
});
