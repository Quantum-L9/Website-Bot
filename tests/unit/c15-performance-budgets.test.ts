// L9_META: layer=test, role=c15_performance_budgets, status=active, version=1.0.0
//
// Campaign 15 L4: budgets are judged per route and metric. A metric that was not measured is
// not_run, never pass. A breach refuses a release only once enforcement is "blocking" (ADR-0025),
// and the committed configuration is advisory under Lighthouse's DevTools mobile preset.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { measurePerformance } from "../../scripts/c15/performance-budgets.js";
import {
  type BudgetConfig,
  contentWithoutJsRatio,
  evaluateBudgets,
  loadBudgetConfig,
  type RouteMeasurement,
  totalBlockingTime,
  transferBytes,
} from "../../src/validation/performance-budgets.js";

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

test("the committed budgets are advisory, under Lighthouse's DevTools mobile preset", () => {
  const committed = config();
  assert.equal(committed.enforcement, "advisory");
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
  const advisory = evaluateBudgets(config(), [route({ page_bytes: 900_000 })]);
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
