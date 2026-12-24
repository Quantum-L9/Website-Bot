// L9_META: layer=test, role=c11_evidence_harness, status=active, version=1.0.0
//
// Campaign 11 lane L5: the evidence harness on a tiny fixture. Every evidence
// file must carry the digests of its inputs, a FAIL must be written as
// evidence rather than tuned away, and a missing result must never read as
// PASS. The two browser-driven passes are injected fakes here, as tests/unit
// does for every real-browser path; the discoverability validator is real.
// The real-browser run is the committed evidence under
// docs/campaigns/campaign-11-sce-gdr-02/evidence/.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import {
  AXE_WCAG_TAGS,
  type BrowserPass,
  clsFromShifts,
  combine,
  compareText,
  confineToLoopback,
  EVIDENCE_FILES,
  EVIDENCE_SCHEMA,
  externalRequestsIn,
  flattenNpmTree,
  type LaunchableBrowserType,
  loopbackAllowed,
  resolveSpec,
  runEvidence,
  sha256,
  treeDigest,
  withinRoot,
} from "../../scripts/c11/evidence.js";
import type {
  RenderSiteOptions,
  RouteVisualExpectation,
  SiteRenderer,
} from "../../src/validation/rendered-site.js";
import { goodSiteFiles, goodSpec, page, writeSite } from "../helpers/discoverabilityFixtures.js";

void test("CLS is the largest session window (1 s gap, 5 s cap)", () => {
  assert.equal(clsFromShifts([]), 0);
  // One window: 0.1 + 0.2.
  assert.equal(
    clsFromShifts([
      { value: 0.1, time: 100 },
      { value: 0.2, time: 600 },
    ]),
    0.3,
  );
  // A gap over 1 s starts a new window; the larger window wins.
  assert.equal(
    clsFromShifts([
      { value: 0.1, time: 0 },
      { value: 0.05, time: 2000 },
      { value: 0.05, time: 2500 },
    ]),
    0.1,
  );
  // A window closes at 5 s even without a gap.
  const steady = Array.from({ length: 12 }, (_, index) => ({ value: 0.01, time: index * 900 }));
  assert.ok(clsFromShifts(steady) < 0.12);
});

void test("gate combination: FAIL wins, an empty set is NOT_RUN, never PASS", () => {
  assert.equal(combine([]), "NOT_RUN");
  assert.equal(combine(["PASS", "PASS"]), "PASS");
  assert.equal(combine(["PASS", "NOT_RUN"]), "NOT_RUN");
  assert.equal(combine(["NOT_RUN", "FAIL", "PASS"]), "FAIL");
});

void test("tree digest binds content and names, not listing order", () => {
  const dir = writeSite({ "a.html": "one", "b/c.html": "two" });
  const first = treeDigest(dir);
  assert.equal(first.files, 2);
  assert.equal(treeDigest(dir).sha256, first.sha256);
  writeFileSync(join(dir, "a.html"), "changed");
  const edited = treeDigest(dir);
  assert.notEqual(edited.sha256, first.sha256);
  renameSync(join(dir, "a.html"), join(dir, "z.html"));
  assert.notEqual(treeDigest(dir).sha256, edited.sha256);
});

void test("path arguments are confined to their root", () => {
  const root = writeSite({ "inside/a.txt": "a" });
  assert.equal(withinRoot(root, "inside/a.txt", "--x"), join(realpathSync(root), "inside/a.txt"));
  assert.equal(withinRoot(root, "not-yet/out", "--out"), join(realpathSync(root), "not-yet/out"));
  assert.throws(() => withinRoot(root, "../escape", "--out"), /--out must be inside/);
  assert.throws(() => withinRoot(root, "/etc/passwd", "--site-spec"), /--site-spec must be inside/);
});

void test("ordering is by code point, independent of locale", () => {
  assert.deepEqual(["b", "a", "B", "_", "a/b"].sort(compareText), ["B", "_", "a", "a/b", "b"]);
});

void test("a site name is a label, never a path", async () => {
  const dist = writeSite(goodSiteFiles());
  for (const site of ["../escape", "a/b", "..", ""]) {
    await assert.rejects(
      runEvidence({ site, outDir: dist, dist, siteSpec: specFile() }),
      /--site must be a plain name/,
      site,
    );
  }
});

void test("an expectation is required and must come from an input, not the site", () => {
  const dist = writeSite(goodSiteFiles());
  assert.throws(() => resolveSpec({ site: "x", outDir: dist, dist }), /expectation is required/);
});

/** A renderer that renders nothing but reports every route passing, with a screenshot. */
function fakeRenderer(externalRequests: string[] = []): SiteRenderer {
  return {
    async render(options: RenderSiteOptions) {
      mkdirSync(options.screenshotDir, { recursive: true });
      const viewports = [...(options.viewports ?? [])];
      const routes = [];
      for (const viewport of viewports)
        for (const route of options.routes) {
          const name = `${route.slug === "/" ? "home" : route.slug.replaceAll("/", "")}-${viewport.name}.png`;
          const screenshot_path = join(options.screenshotDir, name);
          await sharp({
            create: { width: 40, height: 30, channels: 3, background: { r: 20, g: 40, b: 60 } },
          })
            .png()
            .toFile(screenshot_path);
          routes.push({
            route: route.slug,
            viewport: viewport.name,
            url: `http://127.0.0.1:1${route.slug}`,
            http_status: 200,
            screenshot_path,
            console_errors: [],
            failed_requests: [],
            external_requests: externalRequests,
            checks: [
              { name: "route_returns_success", status: "PASS" as const, detail: "HTTP 200" },
            ],
            status: "PASS" as const,
          });
        }
      return {
        schema: "website-bot.rendered-site-validation/v1" as const,
        build_id: options.buildId,
        client_id: options.clientId,
        dist_dir: options.distDir,
        served_from: "http://127.0.0.1:1",
        rendered_at: new Date(0).toISOString(),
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

/** A browser pass with no violations and one unmeasurable LCP. */
const fakeBrowserPass: BrowserPass = async (_dist, routes, viewports) => {
  const axe = [];
  const vitals = [];
  for (const viewport of viewports)
    for (const [index, route] of routes.entries()) {
      axe.push({
        route: route.slug,
        viewport: viewport.name,
        status: "PASS" as const,
        violations: [],
        passes: 12,
        incomplete: [],
        inapplicable: 30,
      });
      const known = index > 0;
      vitals.push({
        route: route.slug,
        viewport: viewport.name,
        lcp_ms: known ? 40 : null,
        lcp_element: known ? "h1" : null,
        lcp_size: known ? 1000 : null,
        cls: known ? 0 : null,
        layout_shifts: 0,
        dom_content_loaded_ms: 5,
        load_ms: 6,
        transfer_bytes: 100,
        status: known ? ("RECORDED" as const) : ("UNKNOWN" as const),
        ...(known ? {} : { detail: "no largest-contentful-paint entry" }),
      });
    }
  return { axe, vitals, blockedRequests: [], chromiumVersion: "fake", axeEngineVersion: "4.14.1" };
};

function specFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "c11-spec-"));
  const path = join(dir, "site-spec.json");
  writeFileSync(path, JSON.stringify(goodSpec()), "utf-8");
  return path;
}

const ONE_VIEWPORT = [{ name: "desktop", width: 1024, height: 768 }];

void test("harness writes every evidence file with its input digests, and records a FAIL", async () => {
  // A passing fixture with one defect: /services/ points its canonical elsewhere.
  const files = goodSiteFiles();
  files["services/index.html"] = page("/services/", {
    canonical: "https://www.example-client.com/elsewhere/",
  });
  const dist = writeSite(files);
  const specPath = specFile();
  const outDir = mkdtempSync(join(tmpdir(), "c11-out-"));

  const summary = await runEvidence({
    site: "fixture",
    outDir,
    dist,
    siteSpec: specPath,
    viewports: ONE_VIEWPORT,
    deps: { renderer: fakeRenderer(), browserPass: fakeBrowserPass },
  });

  const distDigest = treeDigest(dist);
  const specDigest = sha256(readFileSync(specPath));
  for (const file of EVIDENCE_FILES) {
    const path = join(outDir, file);
    assert.ok(existsSync(path), `${file} written`);
    const evidence = JSON.parse(readFileSync(path, "utf-8"));
    assert.equal(evidence.schema, EVIDENCE_SCHEMA, file);
    assert.equal(evidence.site, "fixture", file);
    assert.equal(evidence.inputs.source.sha256, distDigest.sha256, `${file} binds the site`);
    assert.equal(evidence.inputs.expectation.sha256, specDigest, `${file} binds the spec`);
    assert.equal(evidence.built_site.sha256, distDigest.sha256, `${file} binds the served tree`);
  }

  // The defect is reported, not tuned away: discoverability FAILs and so does the run.
  const discoverability = JSON.parse(
    readFileSync(join(outDir, "discoverability-report.json"), "utf-8"),
  );
  assert.equal(discoverability.status, "FAIL");
  assert.ok(
    discoverability.report.checks.some(
      (row: { check_id: string; subject: string; status: string }) =>
        row.check_id === "page.canonical" && row.subject === "/services/" && row.status === "FAIL",
    ),
  );
  assert.match(discoverability.inputs.check_contract.sha256, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(summary.gates, { discoverability: "FAIL", rendered_site: "PASS", axe: "PASS" });
  assert.equal(summary.status, "FAIL");

  const rendered = JSON.parse(readFileSync(join(outDir, "rendered-site-validation.json"), "utf-8"));
  assert.equal(rendered.report.routes.length, 4, "every served page rendered once");

  const axe = JSON.parse(readFileSync(join(outDir, "axe.json"), "utf-8"));
  assert.deepEqual(axe.tags, [...AXE_WCAG_TAGS]);
  assert.equal(axe.results.length, 4);
  assert.equal(axe.engine["axe-core"], "4.14.1");

  // One unmeasurable LCP keeps the lab record INCOMPLETE, with the value null.
  // The measured timings are per-run values, so they are recorded in
  // volatile.json; lab-vitals.json keeps every other field of each row.
  const vitals = JSON.parse(readFileSync(join(outDir, "lab-vitals.json"), "utf-8"));
  assert.equal(vitals.kind, "lab");
  assert.equal(vitals.status, "INCOMPLETE");
  assert.equal(vitals.results[0].status, "UNKNOWN");
  assert.equal(vitals.results[0].lcp_element, null);
  assert.equal("lcp_ms" in vitals.results[0], false, "timings are not in lab-vitals.json");
  const volatile = JSON.parse(readFileSync(join(outDir, "volatile.json"), "utf-8"));
  assert.equal(volatile.lab_vitals_timings[0].lcp_ms, null);
  assert.equal(volatile.lab_vitals_timings[1].lcp_ms, 40);
  assert.equal(summary.lab_vitals, "INCOMPLETE");

  const run = JSON.parse(readFileSync(join(outDir, "run.json"), "utf-8"));
  assert.equal(run.status, "FAIL");
  assert.deepEqual(run.gates, summary.gates);
  assert.equal(run.build.performed, false);
  assert.ok(run.tools["@axe-core/playwright"], "@axe-core/playwright version recorded");
  assert.equal(run.screenshots.files.length, 4);
  for (const shot of run.screenshots.files) {
    const bytes = readFileSync(join(outDir, shot.file));
    assert.equal(sha256(bytes), shot.sha256, `${shot.file} digest`);
  }
});

void test("an unavailable browser is NOT_RUN evidence, never PASS", async () => {
  const dist = writeSite(goodSiteFiles());
  const outDir = mkdtempSync(join(tmpdir(), "c11-out-"));
  const unavailable = (): never => {
    throw new Error("browser unavailable: no chromium");
  };
  const summary = await runEvidence({
    site: "fixture",
    outDir,
    dist,
    siteSpec: specFile(),
    viewports: ONE_VIEWPORT,
    deps: {
      renderer: { render: async () => unavailable() },
      browserPass: async () => unavailable(),
    },
  });
  assert.equal(summary.gates.discoverability, "PASS", "the passing fixture passes discoverability");
  assert.equal(summary.gates.rendered_site, "NOT_RUN");
  assert.equal(summary.gates.axe, "NOT_RUN");
  assert.equal(summary.lab_vitals, "NOT_RUN");
  assert.equal(summary.status, "NOT_RUN");
  for (const file of ["rendered-site-validation.json", "axe.json", "lab-vitals.json"]) {
    const evidence = JSON.parse(readFileSync(join(outDir, file), "utf-8"));
    assert.equal(evidence.status, "NOT_RUN", file);
    assert.match(evidence.detail, /browser unavailable/, file);
  }
  const run = JSON.parse(readFileSync(join(outDir, "run.json"), "utf-8"));
  assert.equal(run.status, "NOT_RUN");
});

void test("the existing renderer's browser is confined to loopback: every context aborts and records other origins", async () => {
  const routes: Array<(route: unknown) => unknown> = [];
  const browserType: LaunchableBrowserType = {
    launch: async () => ({
      newContext: async () => ({
        route: async (_pattern: string, handler: (route: unknown) => unknown) => {
          routes.push(handler);
        },
      }),
    }),
  };
  const originalLaunch = browserType.launch;
  const blocked = new Set<string>();
  const restore = confineToLoopback(browserType, blocked);
  const browser = (await browserType.launch({ headless: true })) as {
    newContext: () => Promise<unknown>;
  };
  await browser.newContext();
  await browser.newContext();
  assert.equal(routes.length, 2, "every context the renderer opens is confined");
  const outcomes: string[] = [];
  const request = (url: string) => ({
    request: () => ({ url: () => url }),
    continue: async () => {
      outcomes.push(`continue ${url}`);
    },
    abort: async (code?: string) => {
      outcomes.push(`abort ${url} ${code}`);
    },
  });
  await routes[0](request("http://127.0.0.1:4321/"));
  await routes[0](request("https://fonts.googleapis.com/css2"));
  await routes[1](request("http://169.254.169.254/latest/meta-data"));
  assert.deepEqual(outcomes, [
    "continue http://127.0.0.1:4321/",
    "abort https://fonts.googleapis.com/css2 blockedbyclient",
    "abort http://169.254.169.254/latest/meta-data blockedbyclient",
  ]);
  assert.deepEqual([...blocked].sort(), [
    "http://169.254.169.254/latest/meta-data",
    "https://fonts.googleapis.com/css2",
  ]);
  restore();
  assert.equal(browserType.launch, originalLaunch, "the original launcher is restored");
  assert.equal(
    loopbackAllowed("http://localhost:4321/"),
    false,
    "only the literal loopback address is allowed",
  );
  assert.equal(loopbackAllowed("data:image/png;base64,AA=="), true);
});

void test("a renderer PASS with external requests is not a PASS, and each request is recorded in run.json", async () => {
  const dist = writeSite(goodSiteFiles());
  const outDir = mkdtempSync(join(tmpdir(), "c11-out-"));
  const external = ["https://cdn.example.com/hero.jpg", "https://tracker.example.com/t.js"];
  const summary = await runEvidence({
    site: "fixture",
    outDir,
    dist,
    siteSpec: specFile(),
    viewports: ONE_VIEWPORT,
    deps: { renderer: fakeRenderer(external), browserPass: fakeBrowserPass },
  });
  assert.equal(summary.gates.rendered_site, "FAIL");
  const rendered = JSON.parse(readFileSync(join(outDir, "rendered-site-validation.json"), "utf8"));
  assert.equal(rendered.report.status, "PASS", "the renderer's own verdict is kept unaltered");
  assert.equal(rendered.status, "FAIL");
  assert.deepEqual(rendered.external_requests, external);
  const run = JSON.parse(readFileSync(join(outDir, "run.json"), "utf8"));
  assert.deepEqual(run.network.rendered_site_external_requests, external);
  assert.deepEqual(
    externalRequestsIn({
      routes: [
        { external_requests: [external[1]] },
        { external_requests: [external[1], external[0]] },
      ],
    }),
    external,
  );
});

void test("the resolved dependency set is flattened, sorted and unique, and an unresolved version stays explicit", () => {
  const tree = {
    name: "site",
    dependencies: {
      astro: {
        version: "7.4.14",
        dependencies: { vite: { version: "7.1.0" }, zod: { version: "4.1.0" } },
      },
      typescript: { version: "5.8.3" },
      "@astrojs/check": { version: "0.9.12", dependencies: { zod: { version: "4.1.0" } } },
      missing: {},
    },
  };
  assert.deepEqual(flattenNpmTree(tree), [
    "@astrojs/check@0.9.12",
    "astro@7.4.14",
    "missing@UNRESOLVED",
    "typescript@5.8.3",
    "vite@7.1.0",
    "zod@4.1.0",
  ]);
  assert.deepEqual(flattenNpmTree({}), []);
});

void test("layered archives extract in order into one site, and every archive is bound in the evidence", async () => {
  const work = mkdtempSync(join(tmpdir(), "c11-layers-"));
  const layer = (name: string, files: Record<string, string>) => {
    const dir = join(work, name);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, "site", rel, ".."), { recursive: true });
      writeFileSync(join(dir, "site", rel), text);
    }
    const archive = join(work, `${name}.tar.gz`);
    const tar = spawnSync("tar", ["-czf", archive, "-C", dir, "site"]);
    assert.equal(tar.status, 0, String(tar.stderr));
    return archive;
  };
  const pages = layer("pages", goodSiteFiles());
  const assets = layer("assets", { "assets/site.css": "body{margin:0}" });
  const outDir = mkdtempSync(join(tmpdir(), "c11-out-"));
  await runEvidence({
    site: "layered",
    outDir,
    distArchive: [pages, assets],
    archiveRoot: "site",
    siteSpec: specFile(),
    viewports: ONE_VIEWPORT,
    deps: { renderer: fakeRenderer(), browserPass: fakeBrowserPass },
  });
  const run = JSON.parse(readFileSync(join(outDir, "run.json"), "utf8"));
  assert.equal(run.inputs.source.kind, "dist-archive");
  assert.deepEqual(
    run.inputs.source.parts.map((part: { sha256: string }) => part.sha256),
    [sha256(readFileSync(pages)), sha256(readFileSync(assets))],
  );
  assert.equal(
    run.inputs.source.files,
    Object.keys(goodSiteFiles()).length + 1,
    "both layers are served",
  );
});

void test("a caller's expectations reach the renderer; without them nothing about the evidence changes", async () => {
  const dist = writeSite(goodSiteFiles());
  const slugs = ["/", "/services", "/contact"];
  const run = async (expectations?: Map<string, RouteVisualExpectation>) => {
    const outDir = mkdtempSync(join(tmpdir(), "c11-out-"));
    const seen: RenderSiteOptions["routes"] = [];
    const renderer = fakeRenderer();
    const summary = await runEvidence({
      site: "fixture",
      outDir,
      dist,
      siteSpec: specFile(),
      viewports: ONE_VIEWPORT,
      ...(expectations ? { expectations } : {}),
      deps: {
        renderer: {
          render(options) {
            seen.push(...options.routes);
            return renderer.render(options);
          },
        },
        browserPass: async (...args) => ({
          ...(await fakeBrowserPass(...args)),
          axeDetail: [{ route: "/", viewport: "desktop", rules: {}, undecided: [] }],
        }),
      },
    });
    return { seen, summary, axe: readFileSync(join(outDir, "axe.json"), "utf8") };
  };
  const plain = await run();
  assert.ok(plain.seen.length > 0 && plain.seen.every((route) => !("expect" in route)));
  assert.equal(plain.summary.axe_detail.length, 1, "what axe decided goes to the caller");
  assert.doesNotMatch(plain.axe, /undecided|axe_detail/, "and never into axe.json");
  const expect = (slug: string): RouteVisualExpectation => ({ images: [], section_order: [slug] });
  const held = await run(
    new Map([...plain.seen.map((route) => route.slug), ...slugs].map((s) => [s, expect(s)])),
  );
  assert.deepEqual(
    held.seen.map((route) => route.expect?.section_order),
    plain.seen.map((route) => [route.slug]),
  );
  const partial = await run(new Map([["/", expect("/")]]));
  assert.equal(partial.summary.gates.rendered_site, "NOT_RUN", "a page without one is not checked");
});
