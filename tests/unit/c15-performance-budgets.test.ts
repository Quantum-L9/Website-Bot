// L9_META: layer=test, role=c15_performance_budgets, status=active, version=1.0.0
//
// Campaign 15 L4: budgets are judged per route and metric. A metric that was not measured is
// not_run, never pass. A breach refuses a release only once enforcement is "blocking" (ADR-0025),
// and the committed configuration blocks, under Lighthouse's DevTools mobile preset, since the runner
// calibration of 2026-12-23.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import {
  type MeasurementEnvironment,
  measurePerformance,
  serveCompressed,
} from "../../scripts/c15/performance-budgets.js";
import { analyticsClientScript, webVitalsScript } from "../../src/stages/analytics-client.js";
import {
  type BudgetConfig,
  contentWithoutJsRatio,
  evaluateBudgets,
  loadBudgetConfig,
  type PerformanceReport,
  type RouteMeasurement,
  totalBlockingTime,
  transferBytes,
} from "../../src/validation/performance-budgets.js";
import { requestedFiles } from "../../src/validation/performance-measure.js";
import { serveDirectory } from "../../src/validation/site-quality/extract-page.js";

const config = (): BudgetConfig => loadBudgetConfig();

const route = (metrics: Partial<RouteMeasurement["metrics"]> = {}): RouteMeasurement => ({
  route: "/",
  metrics: {
    lcp_ms: 900,
    cls: 0,
    total_blocking_time_ms: 10,
    initial_js_bytes: 0,
    page_bytes: 100_000,
    content_without_js_ratio: 1,
    ...metrics,
  },
});

test("the committed budgets block, under Lighthouse's DevTools mobile preset", () => {
  const committed = config();
  // ADR-0025 Decision 5: blocking since the runner calibration of 2026-12-23
  // (docs/evidence/campaign-15/budget-calibration/), by an operator-approved pull request.
  assert.equal(committed.enforcement, "blocking");
  assert.equal(
    committed.decision,
    "docs/adr/ADR-0025-performance-budgets-advisory-then-blocking.md",
  );
  assert.deepEqual(
    [
      committed.conditions.request_latency_ms,
      committed.conditions.download_kbps,
      committed.conditions.upload_kbps,
      committed.conditions.cpu_slowdown,
    ],
    [562.5, 1474.56, 675, 4],
  );
  assert.deepEqual(committed.budgets, {
    lcp_ms: 1800,
    cls: 0.05,
    total_blocking_time_ms: 150,
    initial_js_bytes: 51_200,
    page_bytes: 512_000,
    content_without_js_ratio: 1,
  });
  assert.deepEqual(committed.blocking_requires, { calibrated_sites: 3, runs_per_site: 3 });
});

test("a budget file must name every budget and no other", () => {
  const dir = mkdtempSync(join(tmpdir(), "c15-budgets-"));
  try {
    for (const metric of Object.keys(config().budgets)) {
      const partial = config();
      delete (partial.budgets as Partial<BudgetConfig["budgets"]>)[
        metric as keyof BudgetConfig["budgets"]
      ];
      const path = join(dir, `${metric}.json`);
      writeFileSync(path, JSON.stringify(partial));
      assert.throws(() => loadBudgetConfig(path), new RegExp(`budget ${metric} is missing`));
    }
    const extra = config();
    writeFileSync(
      join(dir, "extra.json"),
      JSON.stringify({ ...extra, budgets: { ...extra.budgets, inp_ms: 200 } }),
    );
    assert.throws(
      () => loadBudgetConfig(join(dir, "extra.json")),
      /budget inp_ms is not a measured/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every budget passes, breaches, or is not_run; not_run never counts as a pass", () => {
  assert.equal(evaluateBudgets(config(), [route()]).status, "PASS");
  const slow = evaluateBudgets(config(), [route({ lcp_ms: 2400 })]);
  assert.equal(slow.status, "BREACH");
  assert.deepEqual(
    slow.rows.filter((row) => row.status !== "pass").map((row) => row.metric),
    ["lcp_ms"],
  );
  const scriptBound = evaluateBudgets(config(), [route({ content_without_js_ratio: 0.6 })]);
  assert.equal(scriptBound.status, "BREACH", "text that needs script breaches; higher is better");
  const unmeasured = evaluateBudgets(config(), [route({ cls: null })]);
  assert.equal(unmeasured.status, "NOT_RUN");
  assert.equal(unmeasured.rows.find((row) => row.metric === "cls")?.status, "not_run");
  assert.equal(evaluateBudgets(config(), []).status, "NOT_RUN", "nothing measured is not a pass");
});

test("a breach refuses a release only under blocking enforcement", () => {
  const advisory = evaluateBudgets({ ...config(), enforcement: "advisory" }, [
    route({ page_bytes: 900_000 }),
  ]);
  assert.equal(advisory.refuses_release, false);
  const blocking = evaluateBudgets({ ...config(), enforcement: "blocking" }, [
    route({ page_bytes: 900_000 }),
  ]);
  assert.equal(blocking.refuses_release, true);
  const notRun = evaluateBudgets({ ...config(), enforcement: "blocking" }, [
    route({ lcp_ms: null }),
  ]);
  assert.equal(notRun.refuses_release, true, "blocking refuses what it could not measure");
  assert.equal(
    evaluateBudgets({ ...config(), enforcement: "blocking" }, [route()]).refuses_release,
    false,
  );
});

test("the helpers: gzip for text, raw for binary; blocking time; script-free content", () => {
  const dir = mkdtempSync(join(tmpdir(), "c15-bytes-"));
  try {
    writeFileSync(join(dir, "a.html"), "<p>hello</p>".repeat(400));
    writeFileSync(join(dir, "a.woff2"), Buffer.alloc(1000, 7));
    assert.ok(transferBytes(dir, "a.html") < 4800, "text is counted compressed");
    assert.equal(transferBytes(dir, "a.woff2"), 1000, "a font is counted as shipped");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(totalBlockingTime([30, 80, 250]), 230);
  assert.equal(contentWithoutJsRatio("Hello world again", "hello WORLD again"), 1);
  assert.equal(contentWithoutJsRatio("one two three four", "one two"), 0.5);
  assert.equal(contentWithoutJsRatio("", "anything"), 1);
});

test("a real throttled measurement of a small built page records every metric", {
  timeout: 300_000,
}, async () => {
  const dist = mkdtempSync(join(tmpdir(), "c15-perf-dist-"));
  try {
    mkdirSync(join(dist, "about"));
    const page = (title: string) =>
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1><p>${"Plain text content. ".repeat(40)}</p></main></body></html>`;
    writeFileSync(join(dist, "index.html"), page("Home"));
    writeFileSync(join(dist, "about", "index.html"), page("About"));
    const report = await measurePerformance({ distDir: dist, config: config() });
    assert.deepEqual(
      report.routes.map((r) => r.route),
      ["/", "/about"],
    );
    for (const measured of report.routes) {
      for (const [metric, value] of Object.entries(measured.metrics))
        assert.notEqual(value, null, `${measured.route} ${metric} measured`);
      assert.equal(measured.metrics.initial_js_bytes, 0);
      assert.equal(measured.metrics.content_without_js_ratio, 1);
    }
    assert.equal(
      report.status,
      "PASS",
      JSON.stringify(report.rows.filter((r) => r.status !== "pass")),
    );
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test("each route lists the files it requested, at the bytes page_bytes counted", {
  timeout: 300_000,
}, async () => {
  const dist = mkdtempSync(join(tmpdir(), "c15-perf-files-"));
  try {
    writeFileSync(
      join(dist, "index.html"),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Files</title><link rel="stylesheet" href="/style.css"></head><body><main><h1>Files</h1><p>${"Text. ".repeat(50)}</p><img alt="A picture" src="/pic.png" width="40" height="40"></main></body></html>`,
    );
    writeFileSync(
      join(dist, "style.css"),
      `main { color: #222; }\n${"p { margin: 0 }\n".repeat(200)}`,
    );
    writeFileSync(join(dist, "pic.png"), randomBytes(30_000));
    const report = await measurePerformance({ distDir: dist, config: config(), runs: 2 });
    const [home] = report.routes;
    assert.ok(home?.files, JSON.stringify(home));
    assert.deepEqual(
      home.files,
      ["pic.png", "index.html", "style.css"]
        .map((file) => ({ file, bytes: transferBytes(dist, file), runs: 2 }))
        .sort((a, b) => b.bytes - a.bytes),
      "every built file once, largest first, requested by both runs",
    );
    assert.equal(
      home.files.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0),
      home.metrics.page_bytes,
      "the listed bytes are the page weight",
    );
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test("the runs' files merge into one list that says how many runs requested each", () => {
  assert.deepEqual(
    requestedFiles([
      {
        files: [
          { file: "index.html", bytes: 900 },
          { file: "logo.jpg", bytes: 348_237 },
        ],
      },
      {
        files: [
          { file: "logo.jpg", bytes: 348_237 },
          { file: "index.html", bytes: 900 },
          { file: "https://cdn.example/a.js", bytes: null },
        ],
      },
    ]),
    [
      { file: "logo.jpg", bytes: 348_237, runs: 2 },
      { file: "index.html", bytes: 900, runs: 2 },
      { file: "https://cdn.example/a.js", bytes: null, runs: 1 },
    ],
  );
});

const html = (body: string, head = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title>${head}</head><body><main><h1>Heading</h1><p>Plain text content.</p>${body}</main></body></html>`;

/** A throwaway dist whose pages may name another loopback host, which is a different origin. */
async function withDist(
  otherHost: RequestListener,
  files: (other: string) => Record<string, string>,
  use: (dist: string) => Promise<void>,
): Promise<void> {
  const dist = mkdtempSync(join(tmpdir(), "c15-perf-dist-"));
  const server = createServer(otherHost);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const { port } = server.address() as AddressInfo;
    for (const [file, body] of Object.entries(files(`http://127.0.0.1:${port}`))) {
      mkdirSync(dirname(join(dist, file)), { recursive: true });
      writeFileSync(join(dist, file), body);
    }
    await use(dist);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    rmSync(dist, { recursive: true, force: true });
  }
}

test("the measured server sends the compressed bytes page_bytes counts; other callers get the file", async () => {
  const dist = mkdtempSync(join(tmpdir(), "c15-gzip-"));
  const page = html("<p>text</p>".repeat(5000));
  writeFileSync(join(dist, "index.html"), page);
  writeFileSync(join(dist, "a.woff2"), Buffer.alloc(1000, 7));
  const transfer = (url: string, headers: Record<string, string>) =>
    new Promise<{ encoding: string | undefined; bytes: number }>((done, fail) => {
      get(url, { headers }, (response) => {
        let bytes = 0;
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
        });
        response.on("end", () => done({ encoding: response.headers["content-encoding"], bytes }));
      }).on("error", fail);
    });
  const accepts = { "accept-encoding": "gzip, deflate, br" };
  const plain = { encoding: undefined, bytes: Buffer.byteLength(page) };
  const measured = await serveCompressed(dist);
  const shared = await serveDirectory(dist);
  try {
    assert.deepEqual(await transfer(`${measured.url}/`, accepts), {
      encoding: "gzip",
      bytes: transferBytes(dist, "index.html"),
    });
    assert.deepEqual(await transfer(`${measured.url}/a.woff2`, accepts), {
      encoding: undefined,
      bytes: 1000,
    });
    assert.deepEqual(await transfer(`${measured.url}/`, {}), plain, "only when accepted");
    assert.deepEqual(await transfer(`${shared.url}/`, accepts), plain, "other observers unchanged");
  } finally {
    await Promise.all([measured.close(), shared.close()]);
    rmSync(dist, { recursive: true, force: true });
  }
});

test("a route that cannot be measured is not_run with its reason; the others are measured and the report is written", {
  timeout: 120_000,
}, async () => {
  await withDist(
    () => {
      // Never answers, so the page that asks for it never finishes loading.
    },
    (other) => ({
      "index.html": html(""),
      "moved.html": html("", '<meta http-equiv="refresh" content="0;url=/">'),
      "stuck.html": html(`<img alt="" src="${other}/never.png">`),
    }),
    async (dist) => {
      const out = join(dist, "report", "report.json");
      const script = "scripts/c15/performance-budgets.ts";
      // Advisory, so the script exits 0 on a NOT_RUN report; blocking would exit 1.
      const budgets = join(dist, "advisory-budgets.json");
      writeFileSync(budgets, JSON.stringify({ ...config(), enforcement: "advisory" }));
      await promisify(execFile)(process.execPath, [
        ...["--import", "tsx", script, "--dist", dist, "--out", out, "--budgets", budgets],
        ...["--navigation-timeout-ms", "6000"],
      ]); // rejects on a non-zero exit
      const report = JSON.parse(readFileSync(out, "utf8")) as PerformanceReport & {
        environment: MeasurementEnvironment;
      };
      assert.equal(report.enforcement, "advisory");
      const { environment } = report;
      assert.match(environment.browser, /^chromium \d+\.\d+/, "the browser build that measured");
      assert.match(environment.playwright, /^\d+\.\d+\.\d+/);
      assert.ok(environment.cpus > 0);
      assert.equal(environment.load_average.before.length, 3);
      assert.equal(environment.load_average.after.length, 3);
      assert.equal(report.status, "NOT_RUN");
      const statuses = (path: string) => [
        ...new Set(report.rows.filter((row) => row.route === path).map((row) => row.status)),
      ];
      assert.deepEqual(statuses("/"), ["pass"], JSON.stringify(report.routes));
      assert.deepEqual(statuses("/moved"), ["not_run"]);
      assert.deepEqual(statuses("/stuck"), ["not_run"]);
      const detail = (path: string) => report.routes.find((r) => r.route === path)?.detail ?? "";
      assert.match(detail("/stuck"), /run 1 of 1: .*Timeout 6000ms exceeded/);
      assert.match(detail("/moved"), /navigat/);
    },
  );
});

test("inline script and script from another host count as JavaScript, or leave the row not_run", {
  timeout: 120_000,
}, async () => {
  // Random hex halves under gzip, so both stand-ins stay far over the 51,200 byte budget.
  const script = `window.x = "${randomBytes(150_000).toString("hex")}";`;
  await withDist(
    (request, response) => {
      if (request.url !== "/static/array.js") return void request.socket.destroy();
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(script);
    },
    (other) => ({
      "blocked.html": html(`<script src="${other}/blocked.js"></script>`),
      "inline.html": html(
        `<script type="application/ld+json">{"a":"${"b".repeat(9000)}"}</script><script>${script}</script>`,
      ),
      "loader.js": `const s = document.createElement("script"); s.src = "${other}/static/array.js"; document.head.append(s);`,
      "vendor.html": html(`<script src="/loader.js"></script>`),
    }),
    async (dist) => {
      const report = await measurePerformance({
        distDir: dist,
        config: config(),
        navigationTimeoutMs: 20_000,
      });
      const js = (path: string) =>
        report.rows.find((row) => row.route === path && row.metric === "initial_js_bytes");
      const detail = JSON.stringify(report.routes);
      assert.equal(js("/vendor")?.status, "breach", detail);
      assert.ok((js("/vendor")?.value ?? 0) > script.length, "the vendor bytes and the loader");
      assert.equal(js("/inline")?.status, "breach", detail);
      assert.equal(js("/blocked")?.status, "not_run", detail);
      assert.match(
        report.routes.find((r) => r.route === "/blocked")?.detail ?? "",
        /not sized: script http:\/\/127\.0\.0\.1:\d+\/blocked\.js/,
      );
      for (const measured of report.routes)
        assert.notEqual(measured.metrics.lcp_ms, null, "the timings are still measured");
      const vendor = report.routes.find((r) => r.route === "/vendor")?.files ?? [];
      assert.ok(
        vendor.some(
          ({ file, bytes }) => /^http:\/\/127\.0\.0\.1:\d+\/static\/array\.js$/.test(file) && bytes,
        ),
        `the other host's script is listed with the bytes it sent: ${JSON.stringify(vendor)}`,
      );
    },
  );
});

test("a page with the shipped analytics keeps the JavaScript budget, the measurement file counted", {
  timeout: 120_000,
}, async () => {
  await withDist(
    (request) => void request.socket.destroy(),
    (other) => ({
      "l9-shell/analytics.js": analyticsClientScript(),
      "l9-shell/vitals.js": webVitalsScript(),
      "index.html": html(
        "",
        `<script src="/l9-shell/analytics.js" defer data-posthog-key="phc_test" data-posthog-host="${other}"></script>`,
      ),
    }),
    async (dist) => {
      const report = await measurePerformance({ distDir: dist, config: config() });
      assert.equal(report.status, "PASS", JSON.stringify(report.routes));
      const js = report.rows.find((row) => row.metric === "initial_js_bytes")?.value ?? 0;
      const wire = [analyticsClientScript(), webVitalsScript()].map(
        (text) => gzipSync(text).length,
      );
      assert.ok(js >= Math.min(...wire) + Math.max(...wire) - 200 && js < 10_240, `${js} ${wire}`);
      const files = (report.routes[0]?.files ?? []).map(({ file }) => file);
      assert.ok(files.includes("l9-shell/vitals.js"), files.join());
    },
  );
});
