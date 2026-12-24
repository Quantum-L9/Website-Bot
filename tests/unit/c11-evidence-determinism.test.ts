// L9_META: layer=test, role=c11_evidence_determinism, status=active, version=1.0.0
//
// Lane L-WBHARNESS-DET: two harness runs over the same inputs must write the
// same bytes in every reproducible evidence file, whatever scratch directory,
// loopback port or render time each run had. Run-specific values go to
// volatile.json and nowhere else. The capture wrapper must give every context
// and screenshot the stable options without dropping the caller's own.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import {
  type BrowserPass,
  DECODE_IMAGES_EXPRESSION,
  HOLD_IMAGES_SCRIPT,
  installPublishedLockfile,
  type LaunchableBrowserType,
  REPRODUCIBLE_EVIDENCE_FILES,
  runEvidence,
  SCRATCH_PLACEHOLDER,
  SCREENSHOT_TRANSFORM_THREADS,
  SHOW_IMAGES_EXPRESSION,
  STABLE_CAPTURE_CONTEXT_OPTIONS,
  STABLE_CAPTURE_LAUNCH_ARGS,
  STABLE_LOOPBACK_ORIGIN,
  STABLE_SCREENSHOT_OPTIONS,
  splitVitalsTimings,
  stabilizeCapture,
  stabilizeEvidence,
  transformScreenshot,
  WORK_PLACEHOLDER,
  withWorkPlaceholder,
} from "../../scripts/c11/evidence.js";
import {
  type RenderSiteOptions,
  SETTLE_IMAGES_EXPRESSION,
  type SiteRenderer,
} from "../../src/validation/rendered-site.js";
import { goodSiteFiles, goodSpec, writeSite } from "../helpers/discoverabilityFixtures.js";

const WEB_FONT =
  "realized/sce-gdr-02/quantumaipartners_com.v1/public/fonts/space-grotesk-latin-wght.woff2";
const ONE_VIEWPORT = [{ name: "desktop", width: 1024, height: 768 }];

void test("stabilizeEvidence replaces the scratch directory and loopback ports everywhere", () => {
  const scratch = mkdtempSync(join(tmpdir(), "c11-det-"));
  const value = {
    dist_dir: `${scratch}/site/dist`,
    nested: [{ detail: `failed at ${scratch}/site/dist/index.html` }],
    served_from: "http://127.0.0.1:40577",
    url: "http://127.0.0.1:35525/contact/",
    untouched: "https://www.example-client.com/",
    count: 3,
    flag: true,
    empty: null,
  };
  assert.deepEqual(stabilizeEvidence(value, scratch), {
    dist_dir: `${SCRATCH_PLACEHOLDER}/site/dist`,
    nested: [{ detail: `failed at ${SCRATCH_PLACEHOLDER}/site/dist/index.html` }],
    served_from: STABLE_LOOPBACK_ORIGIN,
    url: `${STABLE_LOOPBACK_ORIGIN}/contact/`,
    untouched: "https://www.example-client.com/",
    count: 3,
    flag: true,
    empty: null,
  });
});

void test("withWorkPlaceholder makes npm output from two working directories digest the same", () => {
  const npmJson = (work: string) =>
    JSON.stringify({ name: "site", path: work, dependencies: { astro: { version: "5.0.0" } } });
  const first = mkdtempSync(join(tmpdir(), "c11-evidence-"));
  const second = mkdtempSync(join(tmpdir(), "c11-evidence-"));
  const a = withWorkPlaceholder(npmJson(`${first}/site`), `${first}/site`);
  const b = withWorkPlaceholder(npmJson(`${second}/site`), `${second}/site`);
  assert.equal(a, b);
  assert.match(a, new RegExp(`"path":"${WORK_PLACEHOLDER}"`));
  assert.doesNotMatch(a, /c11-evidence-/);
});

void test("splitVitalsTimings moves only the measured timings out of each row", () => {
  const { stable, timings } = splitVitalsTimings([
    {
      route: "/",
      viewport: "desktop",
      lcp_ms: 112,
      lcp_element: "h1",
      lcp_size: 1000,
      cls: 0,
      layout_shifts: 0,
      dom_content_loaded_ms: 14.1,
      load_ms: 35,
      transfer_bytes: 100,
      status: "RECORDED",
    },
  ]);
  assert.deepEqual(stable, [
    {
      route: "/",
      viewport: "desktop",
      lcp_element: "h1",
      lcp_size: 1000,
      cls: 0,
      layout_shifts: 0,
      transfer_bytes: 100,
      status: "RECORDED",
    },
  ]);
  assert.deepEqual(timings, [
    { route: "/", viewport: "desktop", lcp_ms: 112, dom_content_loaded_ms: 14.1, load_ms: 35 },
  ]);
});

void test("stabilizeCapture adds the stable options and keeps the caller's own", async () => {
  const contextCalls: unknown[] = [];
  const screenshotCalls: unknown[] = [];
  const launchCalls: unknown[] = [];
  const order: string[] = [];
  const names = new Map([
    [HOLD_IMAGES_SCRIPT, "hold"],
    [SETTLE_IMAGES_EXPRESSION, "settle"],
    [DECODE_IMAGES_EXPRESSION, "decode"],
    [SHOW_IMAGES_EXPRESSION, "show"],
  ]);
  const page = {
    addInitScript: async (script: string) => {
      order.push(names.get(script) ?? "other");
    },
    goto: async (url: string) => {
      order.push("goto");
      return url;
    },
    evaluate: async (expression: string) => {
      order.push(names.get(expression) ?? "other");
      return 0;
    },
    screenshot: async (options?: unknown) => {
      order.push("screenshot");
      screenshotCalls.push(options);
      return Buffer.alloc(0);
    },
  };
  const context = { newPage: async () => page };
  const browser = {
    newContext: async (options?: unknown) => {
      contextCalls.push(options);
      return context;
    },
  };
  const browserType: LaunchableBrowserType = {
    launch: async (options?: unknown) => {
      launchCalls.push(options);
      return browser;
    },
  };
  const original = browserType.launch;

  const restore = stabilizeCapture(browserType);
  const launched = (await browserType.launch({
    headless: true,
    args: ["--mute-audio", "--num-raster-threads=1"],
  })) as typeof browser;
  const ctx = (await launched.newContext({ viewport: { width: 390, height: 844 } })) as {
    newPage: () => Promise<typeof page>;
  };
  const opened = await ctx.newPage();
  assert.equal(await opened.goto("http://127.0.0.1/"), "http://127.0.0.1/", "the response is kept");
  await opened.screenshot({ path: "/tmp/x.png", fullPage: true });
  restore();

  assert.deepEqual(contextCalls, [
    { viewport: { width: 390, height: 844 }, ...STABLE_CAPTURE_CONTEXT_OPTIONS },
  ]);
  assert.deepEqual(screenshotCalls, [
    { path: "/tmp/x.png", fullPage: true, ...STABLE_SCREENSHOT_OPTIONS },
  ]);
  assert.deepEqual(
    order,
    ["hold", "goto", "settle", "decode", "show", "decode", "screenshot"],
    "images are painted in one order before the page is read, and are decoded before the capture",
  );
  assert.deepEqual(launchCalls, [
    {
      headless: true,
      args: [
        "--mute-audio",
        "--num-raster-threads=1",
        ...STABLE_CAPTURE_LAUNCH_ARGS.filter((arg) => arg !== "--num-raster-threads=1"),
      ],
    },
  ]);
  assert.equal(browserType.launch, original, "restore puts the original launcher back");
});

void test("a realized tree is installed from the lockfile its published site ships with", () => {
  const work = mkdtempSync(join(tmpdir(), "c11-lock-"));
  const site = "realized/sce-gdr-02/quantumaipartners_com.v1/package.json";
  const packageJson = JSON.parse(readFileSync(site, "utf-8"));
  writeFileSync(join(work, "package.json"), JSON.stringify(packageJson));
  installPublishedLockfile(work);
  const lock = JSON.parse(readFileSync(join(work, "package-lock.json"), "utf-8"));
  const image = JSON.parse(readFileSync("build-sandbox/image/package-lock.json", "utf-8"));
  assert.equal(lock.name, packageJson.name);
  const { "": _own, ...packages } = lock.packages;
  const { "": _image, ...locked } = image.packages;
  assert.deepEqual(packages, locked, "every version is the committed one");
  writeFileSync(join(work, "package.json"), JSON.stringify({ ...packageJson, dependencies: {} }));
  assert.throws(() => installPublishedLockfile(work), /dependencies differ/);
});

/**
 * A renderer whose run-specific values differ on every call, as the real one's
 * do: the loopback port, the render time, and screenshot and dist paths under
 * the run's scratch directory.
 */
function variableRenderer(): SiteRenderer {
  let call = 0;
  return {
    async render(options: RenderSiteOptions) {
      call += 1;
      const port = 40000 + call;
      const viewports = [...(options.viewports ?? ONE_VIEWPORT)];
      const routes = [];
      for (const viewport of viewports)
        for (const route of options.routes) {
          const name = `${route.slug === "/" ? "home" : route.slug.replace(/\//g, "")}-${viewport.name}.png`;
          const screenshot_path = join(options.screenshotDir, name);
          await import("node:fs").then(({ mkdirSync }) =>
            mkdirSync(options.screenshotDir, { recursive: true }),
          );
          await sharp({
            create: { width: 40, height: 30, channels: 3, background: { r: 20, g: 40, b: 60 } },
          })
            .png()
            .toFile(screenshot_path);
          routes.push({
            route: route.slug,
            viewport: viewport.name,
            url: `http://127.0.0.1:${port}${route.slug}`,
            http_status: 200,
            screenshot_path,
            console_errors: [],
            failed_requests: [],
            external_requests: [],
            checks: [
              {
                name: "route_returns_success",
                status: "PASS" as const,
                detail: `${options.distDir}/index.html`,
              },
            ],
            status: "PASS" as const,
          });
        }
      return {
        schema: "website-bot.rendered-site-validation/v1" as const,
        build_id: options.buildId,
        client_id: options.clientId,
        dist_dir: options.distDir,
        served_from: `http://127.0.0.1:${port}`,
        rendered_at: new Date(Date.UTC(2026, 0, 1, 0, 0, call)).toISOString(),
        browser: { engine: "chromium" as const, version: "fake" },
        viewports,
        site_checks: [],
        routes,
        summary: {
          routes: options.routes.length,
          renders: routes.length,
          passed: routes.length,
          failed: 0,
        },
        status: "PASS" as const,
      };
    },
  };
}

/** A browser pass whose measured timings differ on every call. */
function variableBrowserPass(): BrowserPass {
  let call = 0;
  return async (_dist, routes, viewports) => {
    call += 1;
    const axe = [];
    const vitals = [];
    for (const viewport of viewports)
      for (const route of routes) {
        axe.push({
          route: route.slug,
          viewport: viewport.name,
          status: "PASS" as const,
          violations: [],
          passes: 12,
          incomplete: [],
          inapplicable: 30,
        });
        vitals.push({
          route: route.slug,
          viewport: viewport.name,
          lcp_ms: 40 + call,
          lcp_element: "h1",
          lcp_size: 1000,
          cls: 0,
          layout_shifts: 0,
          dom_content_loaded_ms: 5 + call / 10,
          load_ms: 6 + call,
          transfer_bytes: 100,
          status: "RECORDED" as const,
        });
      }
    return {
      axe,
      vitals,
      blockedRequests: [],
      chromiumVersion: "fake",
      axeEngineVersion: "4.14.1",
    };
  };
}

void test("two runs over the same inputs write identical reproducible files; only volatile.json differs", async () => {
  const dist = writeSite(goodSiteFiles());
  const specDir = mkdtempSync(join(tmpdir(), "c11-spec-"));
  const specPath = join(specDir, "site-spec.json");
  writeFileSync(specPath, JSON.stringify(goodSpec()), "utf-8");
  const renderer = variableRenderer();
  const browserPass = variableBrowserPass();

  const outDirs: string[] = [];
  for (let run = 0; run < 2; run += 1) {
    const outDir = mkdtempSync(join(tmpdir(), "c11-det-out-"));
    outDirs.push(outDir);
    await runEvidence({
      site: "fixture",
      outDir,
      dist,
      siteSpec: specPath,
      viewports: ONE_VIEWPORT,
      deps: { renderer, browserPass },
    });
  }

  for (const file of REPRODUCIBLE_EVIDENCE_FILES) {
    const [first, second] = outDirs.map((dir) => readFileSync(join(dir, file), "utf-8"));
    assert.equal(first, second, `${file} is byte-identical across the two runs`);
    assert.doesNotMatch(first as string, /127\.0\.0\.1:\d/, `${file} names no loopback port`);
    assert.doesNotMatch(first as string, /c11-evidence-[A-Za-z0-9]{6}/, `${file} names no scratch`);
    assert.doesNotMatch(first as string, /"(rendered_at|started_at|finished_at|lcp_ms|load_ms)"/);
  }

  const [firstVolatile, secondVolatile] = outDirs.map((dir) =>
    JSON.parse(readFileSync(join(dir, "volatile.json"), "utf-8")),
  );
  assert.notEqual(firstVolatile.rendered_at, secondVolatile.rendered_at);
  assert.notDeepEqual(firstVolatile.lab_vitals_timings, secondVolatile.lab_vitals_timings);
  assert.equal(firstVolatile.lab_vitals_timings[0].lcp_ms, 41);
  assert.equal(secondVolatile.lab_vitals_timings[0].lcp_ms, 42);
  assert.ok(firstVolatile.started_at && firstVolatile.finished_at, "run times are recorded");
  assert.ok(firstVolatile.revision, "the revision is recorded");

  const run = JSON.parse(readFileSync(join(outDirs[0] as string, "run.json"), "utf-8"));
  assert.deepEqual(run.reproducible.files, [...REPRODUCIBLE_EVIDENCE_FILES]);
  assert.deepEqual(run.screenshots.capture, {
    launch_args: [...STABLE_CAPTURE_LAUNCH_ARGS],
    context: STABLE_CAPTURE_CONTEXT_OPTIONS,
    screenshot: STABLE_SCREENSHOT_OPTIONS,
    after_load: "images painted one at a time, the largest first, once all are decoded",
    before_screenshot: "every image loaded and decoded, then two animation frames",
  });
  assert.equal(run.screenshots.transform_threads, SCREENSHOT_TRANSFORM_THREADS);
});

/** A deterministic many-colour image: enough colours that the 128-colour quantizer works hard. */
async function noisyCapture(): Promise<Buffer> {
  const width = 1280;
  const height = 900;
  const pixels = Buffer.alloc(width * height * 3);
  let state = 0x2545f491;
  for (let i = 0; i < pixels.length; i += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    pixels[i] = (state >>> 0) & 0xff;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

void test("the screenshot transform gives the same bytes whatever the libvips thread setting", async () => {
  const capture = await noisyCapture();
  const previous = sharp.concurrency();
  try {
    const outputs: Buffer[] = [];
    for (const threads of [1, 4, 8]) {
      sharp.concurrency(threads);
      outputs.push(await transformScreenshot(capture));
      assert.equal(sharp.concurrency(), threads, "the caller's thread setting is restored");
    }
    assert.ok(outputs[0]?.equals(outputs[1] as Buffer), "1 and 4 threads agree");
    assert.ok(outputs[0]?.equals(outputs[2] as Buffer), "1 and 8 threads agree");
  } finally {
    sharp.concurrency(previous);
  }
});

void test("a page is read in its own typeface, however late the file arrives", async () => {
  const font = readFileSync(join(process.cwd(), WEB_FONT));
  const page = `<style>@font-face{font-family:Late;src:url(/late.woff2);font-display:swap}
    p{font:40px Late,monospace;width:max-content}</style><p>Start the Conversation</p>`;
  const server = createServer((request, response) => {
    if (request.url !== "/late.woff2")
      return void response.setHeader("content-type", "text/html").end(page);
    setTimeout(() => response.setHeader("access-control-allow-origin", "*").end(font), 700);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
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
