// L9_META: layer=script, role=c15_performance_budgets, status=active, version=1.0.0
//
// Campaign 15 L4: measure a compiled site under controlled mobile conditions and judge it against
// config/performance-budgets.json (ADR-0025). Every route is loaded in headless Chromium through a
// CDP session that applies the configured network and CPU throttling; the W6 harness's own vitals
// observers record LCP and layout shifts, a long-task observer gives total blocking time (the lab
// proxy for INP, which needs real interaction), byte budgets are the gzip size of the requested
// built files, and a second, JavaScript-disabled load checks that the page's text needs no script.
//
//   npx tsx scripts/c15/performance-budgets.ts (--realized <tree> | --dist <dir>) --out <json> [--runs 3]
//
// It exits 0 under advisory enforcement whatever the verdict, and 1 when enforcement is blocking
// and the verdict is not PASS. The report is evidence: nothing here relaxes a budget.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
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
import {
  discoverRoutes,
  indexDirectory,
  resolveStaticFile,
  serveDirectory,
} from "../../src/validation/site-quality/extract-page.js";
import {
  clsFromShifts,
  type RawVitals,
  VITALS_INIT_SCRIPT,
  VITALS_READ_EXPRESSION,
} from "../c11/evidence.js";

const LONG_TASK_INIT_SCRIPT = `(() => {
  if (window.__c15LongTasks) return;
  const tasks = [];
  Object.defineProperty(window, "__c15LongTasks", { value: tasks });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push(entry.duration);
    }).observe({ type: "longtask", buffered: true });
  } catch (error) { tasks.push(-1); }
})();`;

const median = (values: number[]): number | null => {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
};

interface RunSample {
  lcp_ms: number | null;
  cls: number | null;
  total_blocking_time_ms: number | null;
  lcp_element: string | null;
  files: string[];
  text: string;
  error?: string;
}

async function sampleRoute(
  config: BudgetConfig,
  baseUrl: string,
  distDir: string,
  route: string,
): Promise<RunSample> {
  const browser = await chromium.launch({ headless: true });
  try {
    const { viewport } = config.conditions;
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.device_scale_factor,
      isMobile: true,
      hasTouch: true,
    });
    await context.addInitScript(VITALS_INIT_SCRIPT);
    await context.addInitScript(LONG_TASK_INIT_SCRIPT);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: config.conditions.request_latency_ms,
      downloadThroughput: (config.conditions.download_kbps * 1024) / 8,
      uploadThroughput: (config.conditions.upload_kbps * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: config.conditions.cpu_slowdown });
    const response = await page.goto(`${baseUrl}${route}`, { waitUntil: "load", timeout: 120_000 });
    if (response?.status() !== 200)
      return {
        lcp_ms: null,
        cls: null,
        total_blocking_time_ms: null,
        lcp_element: null,
        files: [],
        text: "",
        error: `HTTP ${response?.status() ?? "no response"}`,
      };
    await page.waitForTimeout(config.conditions.settle_ms_after_load);
    const raw = await page.evaluate<RawVitals>(VITALS_READ_EXPRESSION);
    const tasks = await page.evaluate<number[]>("window.__c15LongTasks || [-1]");
    const urls = await page.evaluate<string[]>(
      "[location.href, ...performance.getEntriesByType('resource').map((r) => r.name)]",
    );
    const text = await page.evaluate<string>("document.body ? document.body.innerText : ''");
    const index = indexDirectory(distDir);
    const files = [
      ...new Set(
        urls
          .filter((url) => url.startsWith(baseUrl))
          .map((url) => resolveStaticFile(index, new URL(url).pathname))
          .filter((file): file is string => Boolean(file))
          .map((file) => relative(distDir, file).replaceAll("\\", "/")),
      ),
    ];
    return {
      lcp_ms:
        typeof raw.lcp === "number" && raw.errors.length === 0 ? Number(raw.lcp.toFixed(1)) : null,
      cls: raw.errors.some((e) => e.startsWith("cls")) ? null : clsFromShifts(raw.shifts),
      total_blocking_time_ms: tasks.includes(-1) ? null : totalBlockingTime(tasks),
      lcp_element: raw.lcp_element,
      files,
      text,
    };
  } finally {
    await browser.close();
  }
}

async function textWithoutJs(
  config: BudgetConfig,
  baseUrl: string,
  route: string,
): Promise<string> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: {
        width: config.conditions.viewport.width,
        height: config.conditions.viewport.height,
      },
    });
    const page = await context.newPage();
    await page.goto(`${baseUrl}${route}`, { waitUntil: "load", timeout: 60_000 });
    return await page.evaluate<string>("document.body ? document.body.innerText : ''");
  } finally {
    await browser.close();
  }
}

/** Measure every route of a built dist/ `runs` times; timings are the median across runs. */
export async function measurePerformance(options: {
  distDir: string;
  config?: BudgetConfig;
  routes?: string[];
  runs?: number;
}): Promise<PerformanceReport> {
  const config = options.config ?? loadBudgetConfig();
  const runs = Math.max(1, options.runs ?? 1);
  const routes = options.routes ?? discoverRoutes(options.distDir);
  const served = await serveDirectory(options.distDir);
  const measured: RouteMeasurement[] = [];
  try {
    for (const route of routes) {
      const samples: RunSample[] = [];
      for (let run = 0; run < runs; run += 1)
        samples.push(await sampleRoute(config, served.url, options.distDir, route));
      const ok = samples.filter((sample) => !sample.error);
      const first = ok[0];
      const files = first?.files ?? [];
      const bytes = (filter: (file: string) => boolean) =>
        first
          ? files
              .filter(filter)
              .reduce((sum, file) => sum + transferBytes(options.distDir, file), 0)
          : null;
      const pick = (key: "lcp_ms" | "cls" | "total_blocking_time_ms") =>
        ok.some((sample) => sample[key] === null)
          ? null
          : median(ok.map((sample) => sample[key] as number));
      measured.push({
        route,
        metrics: {
          lcp_ms: pick("lcp_ms"),
          cls: pick("cls"),
          total_blocking_time_ms: pick("total_blocking_time_ms"),
          initial_js_bytes: bytes((file) => /\.m?js$/i.test(file)),
          page_bytes: bytes(() => true),
          content_without_js_ratio: first
            ? contentWithoutJsRatio(first.text, await textWithoutJs(config, served.url, route))
            : null,
        },
        lcp_element: first?.lcp_element ?? null,
        ...(samples.some((sample) => sample.error)
          ? {
              detail: samples
                .map((sample) => sample.error)
                .filter(Boolean)
                .join("; "),
            }
          : {}),
      });
    }
  } finally {
    await served.close();
  }
  return evaluateBudgets(config, measured);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      realized: { type: "string" },
      dist: { type: "string" },
      out: { type: "string" },
      runs: { type: "string" },
      budgets: { type: "string" },
    },
  });
  if (!values.out || (!values.realized && !values.dist))
    throw new Error(
      "usage: (--realized <tree> | --dist <dir>) --out <json> [--runs N] [--budgets <json>]",
    );
  const config = loadBudgetConfig(values.budgets);
  let work: string | undefined;
  let distDir = values.dist ? resolve(values.dist) : "";
  try {
    if (values.realized) {
      work = mkdtempSync(join(tmpdir(), "c15-perf-"));
      const built = await compilerPipeline({ root: process.cwd(), config: {} as never }).build(
        resolve(values.realized),
        join(work, "site"),
      );
      if (!("dist" in built)) throw new Error(`build failed: ${JSON.stringify(built)}`);
      distDir = (built as { dist: string }).dist;
    }
    const report = await measurePerformance({ distDir, config, runs: Number(values.runs ?? 1) });
    mkdirSync(dirname(resolve(values.out)), { recursive: true });
    writeFileSync(
      resolve(values.out),
      `${JSON.stringify({ ...report, source: values.realized ?? values.dist, runs: Number(values.runs ?? 1) }, null, 2)}\n`,
    );
    console.log(`${values.out}: ${report.status} (${report.enforcement})`);
    if (report.refuses_release) process.exitCode = 1;
  } finally {
    if (work) rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
