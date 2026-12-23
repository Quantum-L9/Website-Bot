// L9_META: layer=test, role=c11_heading_order, status=active, version=1.0.0
//
// The shell's headings keep their order on every screen: an h1 is larger than any h2, an h2 than any
// h3. On phones the h2 of a site with a dramatic type ratio used to be larger than its h1 (40.5 px
// under 36 px), because only the display scales shrank with the screen. Measured in a real browser on
// the shell's own stylesheet; at 1440 px wide the lower scales are the type ratio's own values. A lower
// heading set in a display scale keeps under the h1 of its own page too, and over its own h3.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { parse } from "yaml";

const STYLES = readFileSync("templates/sce-gdr-02/src/styles/global.css.template", "utf8");
const SPECS = "semantic/sce-gdr-02/presentation";
// The shell's own scales (src/lib/presentation.ts SCALE), read from its source.
const scale = (name: string): Record<string, string> => {
  const source = readFileSync("templates/sce-gdr-02/src/lib/presentation.ts.template", "utf8");
  const body = new RegExp(`${name}: \\{([^}]*)\\}`).exec(source)?.[1] ?? "";
  return Object.fromEntries(
    [...body.matchAll(/(\w+): "([^"]+)"/g)].map((match) => [match[1], match[2]]),
  );
};

const SCREENS = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [844, 390],
] as const;

test("h1 > h2 > h3 on every screen, for every type scale the committed sites and the schema allow", async () => {
  const bases = scale("base");
  const ratios = scale("contrast");
  const used = readdirSync(SPECS)
    .filter((name) => name.endsWith(".presentation.yaml"))
    .map((name) => {
      const spec = parse(readFileSync(join(SPECS, name), "utf8")) as {
        visual_system: { type: { scale: { base: string; contrast: string } } };
      };
      return spec.visual_system.type.scale;
    });
  assert.ok(
    used.length >= 6 && used.every(({ base, contrast }) => bases[base] && ratios[contrast]),
  );
  const browser = await chromium.launch();
  try {
    for (const base of Object.values(bases))
      for (const ratio of Object.values(ratios))
        for (const [width, height] of SCREENS) {
          const page = await browser.newPage({ viewport: { width, height } });
          await page.setContent(
            `<html style="--type-base:${base};--type-ratio:${ratio};--gutter:1rem"><head><style>${STYLES}</style></head><body><main>
              <section class="section fold"><h1 class="heading scale-display">A</h1></section>
              <section class="section fold"><h1 class="heading scale-monumental">A</h1></section>
              <section class="section"><h1 class="heading scale-display">A</h1>
              <h2 class="heading scale-h2">B</h2><h3 class="heading scale-h3">C</h3></section></main></body></html>`,
          );
          const at = `${base} x${ratio} at ${width}x${height}`;
          const large: number[] = [];
          for (const [fold, own] of [
            ["fold", "display"],
            ["fold", "monumental"],
            ["", "display"],
            ["", "monumental"],
          ]) {
            const other = await browser.newPage({ viewport: { width, height } });
            await other.setContent(
              `<html style="--type-base:${base};--type-ratio:${ratio};--gutter:1rem"><head><style>${STYLES}</style></head><body><main>
              <section class="section ${fold}"><h1 class="heading scale-${own}">A</h1></section>
              <section class="section"><h2 class="heading scale-monumental">B</h2><h2 class="heading scale-display">B</h2><h3 class="heading scale-h3">C</h3></section></main></body></html>`,
            );
            const [h1, monumental, display, h3] = (await other.evaluate(
              "[...document.querySelectorAll('h1, h2, h3')].map((el) => parseFloat(getComputedStyle(el).fontSize))",
            )) as [number, number, number, number];
            await other.close();
            const seen = `${at}: ${fold} ${own} h1 ${h1}, h2 ${monumental} and ${display}, h3 ${h3}`;
            assert.ok(h1 > monumental && h1 > display, seen);
            assert.ok(monumental >= display && display > h3, seen);
            large.push(monumental);
          }
          // The desktop keeps its large statements: well over the ordinary h2.
          if (width === 1440 && base === "1.0625rem" && ratio === "1.5")
            assert.ok(Math.min(...large) >= 58, `${at}: ${large}`);
          const sizes = (await page.evaluate(
            "[...document.querySelectorAll('h1, h2, h3')].map((el) => parseFloat(getComputedStyle(el).fontSize))",
          )) as number[];
          await page.close();
          const h3 = sizes.pop() ?? 0;
          const h2 = sizes.pop() ?? 0;
          const seen = `${at}: h1 ${sizes.join("/")}, h2 ${h2}, h3 ${h3}`;
          assert.ok(
            sizes.every((h1) => h1 > h2),
            seen,
          );
          assert.ok(h2 > h3, seen);
          if (width !== 1440) continue;
          const rem = Number.parseFloat(base) * 16;
          assert.ok(Math.abs(h2 - rem * Number(ratio) ** 2) < 0.1, `desktop h2 unchanged: ${seen}`);
          assert.ok(Math.abs(h3 - rem * Number(ratio)) < 0.1, `desktop h3 unchanged: ${seen}`);
        }
  } finally {
    await browser.close();
  }
});
