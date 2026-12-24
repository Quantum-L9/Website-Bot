// L9_META: layer=validation, role=performance_measure, status=active, version=1.1.0
//
// Campaign 15 L4/L6: measure a built dist/ under config/performance-budgets.json's mobile conditions
// (ADR-0025) and judge it. Each route loads in headless Chromium through a CDP session that applies
// the configured network and CPU throttling. The W6 harness's own observers (lab-vitals.ts) record
// LCP and layout shifts. A long-task observer gives total blocking time, the lab proxy for INP,
// which needs real interaction. The loopback server gzips the files whose gzip size is counted, so
// the timings and the byte figures describe the same delivery. A second load with JavaScript
// disabled checks that the page's text needs no script and sizes the inline scripts. A route that
// cannot be loaded is not_run with its reason, never an error.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { relative } from "node:path";
import { gzipSync } from "node:zlib";
import { type BrowserContextOptions, chromium, type Page, type Request } from "playwright";
import {
  clsFromShifts,
  type RawVitals,
  VITALS_INIT_SCRIPT,
  VITALS_READ_EXPRESSION,
} from "./lab-vitals.js";
import {
  type BudgetConfig,
  contentWithoutJsRatio,
  evaluateBudgets,
  isCompressible,
  loadBudgetConfig,
  notRunRoute,
  type PerformanceReport,
  type RequestedFile,
  type RouteMeasurement,
  totalBlockingTime,
  transferBytes,
} from "./performance-budgets.js";
import {
  discoverRoutes,
  indexDirectory,
  resolveStaticFile,
  serveDirectory,
  trimTrailingSlashes,
} from "./site-quality/extract-page.js";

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

/** Bumped when the measurement procedure changes, so figures are not compared or reused across it. */
export const PERFORMANCE_MEASURE_VERSION = "1.1.0";

/** How long one page load may take before the route is recorded as not_run. */
const NAVIGATION_TIMEOUT_MS = 120_000;

export interface MeasureOptions {
  distDir: string;
  config?: BudgetConfig;
  routes?: string[];
  runs?: number;
  navigationTimeoutMs?: number;
}

/**
 * serveDirectory as a host delivers it: the files transferBytes counts at their gzip size are sent
 * gzipped to a client that accepts it. The other observers keep serveDirectory's plain files.
 */
export async function serveCompressed(
  distDir: string,
): Promise<{ url: string; close(): Promise<void> }> {
  const plain = await serveDirectory(distDir);
  const files = indexDirectory(distDir);
  const server = createServer(async (request, response) => {
    try {
      const path = request.url ?? "/";
      const answer = await fetch(`${plain.url}${path}`);
      const file = resolveStaticFile(files, path);
      const gzip =
        file !== undefined &&
        isCompressible(file) &&
        /\bgzip\b/.test(String(request.headers["accept-encoding"] ?? ""));
      const bytes = Buffer.from(await answer.arrayBuffer());
      const body = gzip ? gzipSync(bytes, { level: 9 }) : bytes;
      response.writeHead(answer.status, {
        "content-type": answer.headers.get("content-type") ?? "application/octet-stream",
        ...(gzip ? { "content-encoding": "gzip" } : {}),
        "content-length": String(body.length),
      });
      response.end(body);
    } catch {
      response.destroy();
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      await new Promise<void>((done) => server.close(() => done()));
      await plain.close();
    },
  };
}

interface RunSample {
  lcp_ms: number | null;
  cls: number | null;
  total_blocking_time_ms: number | null;
  /** External script bytes; null when a requested script could not be sized. */
  script_bytes: number | null;
  page_bytes: number | null;
  lcp_element: string | null;
  text: string;
  /** Requests to other hosts whose bytes could not be sized. */
  unsized: string[];
  /** Every file this load requested, each once: built files by path, other hosts by URL. */
  files: Array<{ file: string; bytes: number | null }>;
}

const message = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0] as string;

async function withPage<T>(
  options: BrowserContextOptions,
  use: (page: Page) => Promise<T>,
): Promise<T> {
  const browser = await chromium.launch({ headless: true });
  try {
    return await use(await (await browser.newContext(options)).newPage());
  } finally {
    await browser.close();
  }
}

/** The bytes another host sent for a request, or null when it did not finish or was refused. */
async function otherHostBytes(
  request: Request,
  finished: ReadonlySet<Request>,
): Promise<number | null> {
  if (!finished.has(request)) return null;
  const response = await request.response();
  if (!response || response.status() >= 400) return null;
  return (await request.sizes()).responseBodySize;
}

/** The external script bytes and page bytes one load requested, from this dist and other hosts. */
async function requestedBytes(
  requests: readonly Request[],
  finished: ReadonlySet<Request>,
  baseUrl: string,
  distDir: string,
): Promise<Pick<RunSample, "script_bytes" | "page_bytes" | "unsized" | "files">> {
  const index = indexDirectory(distDir);
  const files = new Set<string>();
  const others = new Map<string, number | null>();
  const unsized: string[] = [];
  let scripts: number | null = 0;
  let page: number | null = 0;
  for (const request of requests) {
    const url = new URL(request.url());
    if (!/^https?:$/.test(url.protocol)) continue;
    if (url.origin === new URL(baseUrl).origin) {
      const file = resolveStaticFile(index, url.pathname);
      if (file) files.add(relative(distDir, file).replaceAll("\\", "/"));
      continue;
    }
    if (/^(ping|beacon)$/.test(request.resourceType())) continue; // a report sent, not page weight
    const isScript = request.resourceType() === "script";
    const bytes = await otherHostBytes(request, finished);
    if (bytes === null) unsized.push(`${request.resourceType()} ${url.origin}${url.pathname}`);
    const key = `${url.origin}${url.pathname}`;
    const sofar = others.has(key) ? (others.get(key) as number | null) : 0;
    others.set(key, sofar === null || bytes === null ? null : sofar + bytes);
    page = page === null || bytes === null ? null : page + bytes;
    if (isScript) scripts = scripts === null || bytes === null ? null : scripts + bytes;
  }
  const listed: RunSample["files"] = [...others].map(([file, bytes]) => ({ file, bytes }));
  for (const file of files) {
    const bytes = transferBytes(distDir, file);
    listed.push({ file, bytes });
    if (page !== null) page += bytes;
    if (scripts !== null && /\.m?js$/i.test(file)) scripts += bytes;
  }
  return {
    script_bytes: scripts,
    page_bytes: page,
    unsized: [...new Set(unsized)],
    files: listed,
  };
}

/**
 * The files a route's runs requested, each once with how many runs requested it, largest first
 * (then by name), so what makes up a route's page weight can be read from its report.
 */
export function requestedFiles(
  samples: ReadonlyArray<{ files: ReadonlyArray<{ file: string; bytes: number | null }> }>,
): RequestedFile[] {
  const merged = new Map<string, RequestedFile>();
  for (const sample of samples)
    for (const { file, bytes } of sample.files) {
      const seen = merged.get(file);
      if (seen) seen.runs += 1;
      else merged.set(file, { file, bytes, runs: 1 });
    }
  return [...merged.values()].sort(
    (a, b) => (b.bytes ?? -1) - (a.bytes ?? -1) || a.file.localeCompare(b.file),
  );
}

/** One throttled load of a route. Throws when the route does not load or leaves its own URL. */
async function sampleRoute(
  config: BudgetConfig,
  baseUrl: string,
  distDir: string,
  route: string,
  navigationTimeoutMs: number,
): Promise<RunSample> {
  const { viewport } = config.conditions;
  const context: BrowserContextOptions = {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.device_scale_factor,
    isMobile: true,
    hasTouch: true,
  };
  return withPage(context, async (page) => {
    await page.addInitScript(VITALS_INIT_SCRIPT);
    await page.addInitScript(LONG_TASK_INIT_SCRIPT);
    const requests: Request[] = [];
    const finished = new Set<Request>();
    page.on("request", (request) => requests.push(request));
    page.on("requestfinished", (request) => finished.add(request));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: config.conditions.request_latency_ms,
      downloadThroughput: (config.conditions.download_kbps * 1024) / 8,
      uploadThroughput: (config.conditions.upload_kbps * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: config.conditions.cpu_slowdown });
    const response = await page.goto(`${baseUrl}${route}`, {
      waitUntil: "load",
      timeout: navigationTimeoutMs,
    });
    if (response?.status() !== 200) throw new Error(`HTTP ${response?.status() ?? "no response"}`);
    await page.waitForTimeout(config.conditions.settle_ms_after_load);
    const raw = await page.evaluate<RawVitals>(VITALS_READ_EXPRESSION);
    const tasks = await page.evaluate<number[]>("window.__c15LongTasks || [-1]");
    const text = await page.evaluate<string>("document.body ? document.body.innerText : ''");
    const landed = new URL(page.url());
    if (
      trimTrailingSlashes(landed.href.split(/[?#]/)[0] as string) !==
      trimTrailingSlashes(`${baseUrl}${route}`)
    )
      throw new Error(`the page navigated away to ${landed.pathname}`);
    return {
      lcp_ms:
        typeof raw.lcp === "number" && raw.errors.length === 0 ? Number(raw.lcp.toFixed(1)) : null,
      cls: raw.errors.some((e) => e.startsWith("cls")) ? null : clsFromShifts(raw.shifts),
      total_blocking_time_ms: tasks.includes(-1) ? null : totalBlockingTime(tasks),
      lcp_element: raw.lcp_element,
      text,
      ...(await requestedBytes(requests, finished, baseUrl, distDir)),
    };
  });
}

/** The inline JavaScript in the document as delivered: no script has run, so none is missing. */
const INLINE_SCRIPTS_EXPRESSION = `[...document.scripts]
  .filter((script) => /^(|module|(text|application)\\/(x-)?(java|ecma)script.*)$/i.test(script.type.trim()))
  .map((script) => (script.src.startsWith("data:") ? script.src : script.src ? "" : script.text))
  .join("")`;

/** A second load with JavaScript disabled: the text it shows and the inline JavaScript's bytes. */
async function loadWithoutJs(
  config: BudgetConfig,
  baseUrl: string,
  route: string,
  navigationTimeoutMs: number,
): Promise<{ text: string; inline_script_bytes: number }> {
  const { width, height } = config.conditions.viewport;
  return withPage({ javaScriptEnabled: false, viewport: { width, height } }, async (page) => {
    await page.goto(`${baseUrl}${route}`, { waitUntil: "load", timeout: navigationTimeoutMs });
    const inline = await page.evaluate<string>(INLINE_SCRIPTS_EXPRESSION);
    return {
      text: await page.evaluate<string>("document.body ? document.body.innerText : ''"),
      inline_script_bytes: inline ? gzipSync(inline, { level: 9 }).length : 0,
    };
  });
}

async function measureRoute(
  config: BudgetConfig,
  baseUrl: string,
  distDir: string,
  route: string,
  runs: number,
  navigationTimeoutMs: number,
): Promise<RouteMeasurement> {
  const samples: RunSample[] = [];
  for (let run = 1; run <= runs; run += 1) {
    try {
      samples.push(await sampleRoute(config, baseUrl, distDir, route, navigationTimeoutMs));
    } catch (error) {
      // The figures are medians over every run, so a run that fails leaves the route unmeasured.
      return notRunRoute(route, `run ${run} of ${runs}: ${message(error)}`);
    }
  }
  const first = samples[0] as RunSample;
  const details = [...new Set(samples.flatMap((sample) => sample.unsized))].map(
    (request) => `not sized: ${request}`,
  );
  let withoutJs: Awaited<ReturnType<typeof loadWithoutJs>> | null = null;
  try {
    withoutJs = await loadWithoutJs(config, baseUrl, route, navigationTimeoutMs);
  } catch (error) {
    details.push(`without JavaScript: ${message(error)}`);
  }
  const pick = (
    key: "lcp_ms" | "cls" | "total_blocking_time_ms" | "script_bytes" | "page_bytes",
  ): number | null =>
    samples.some((sample) => sample[key] === null)
      ? null
      : median(samples.map((sample) => sample[key] as number));
  const scripts = pick("script_bytes");
  return {
    route,
    metrics: {
      lcp_ms: pick("lcp_ms"),
      cls: pick("cls"),
      total_blocking_time_ms: pick("total_blocking_time_ms"),
      initial_js_bytes:
        scripts === null || !withoutJs ? null : scripts + withoutJs.inline_script_bytes,
      page_bytes: pick("page_bytes"),
      content_without_js_ratio: withoutJs
        ? contentWithoutJsRatio(first.text, withoutJs.text)
        : null,
    },
    lcp_element: first.lcp_element,
    files: requestedFiles(samples),
    ...(details.length > 0 ? { detail: details.join("; ") } : {}),
  };
}

/**
 * Measure every route of a built dist/ `runs` times; each figure is the median across runs. A
 * route that fails to load, or a browser that does not start, gives null metrics and a `detail`;
 * only an unreadable dist throws.
 */
export async function measureRoutes(options: MeasureOptions): Promise<RouteMeasurement[]> {
  const config = options.config ?? loadBudgetConfig();
  const { distDir, navigationTimeoutMs = NAVIGATION_TIMEOUT_MS } = options;
  const runs = Math.max(1, Math.floor(options.runs ?? 1) || 1);
  const served = await serveCompressed(distDir);
  const measured: RouteMeasurement[] = [];
  try {
    for (const route of options.routes ?? discoverRoutes(distDir))
      measured.push(
        await measureRoute(config, served.url, distDir, route, runs, navigationTimeoutMs),
      );
  } finally {
    await served.close();
  }
  return measured;
}

/** Judge a built dist/: measure every route, then evaluate the budgets. */
export async function measurePerformance(options: MeasureOptions): Promise<PerformanceReport> {
  const config = options.config ?? loadBudgetConfig();
  return evaluateBudgets(config, await measureRoutes({ ...options, config }));
}
