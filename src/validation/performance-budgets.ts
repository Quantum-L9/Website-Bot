// L9_META: layer=validation, role=performance_budgets, status=active, version=1.0.0
//
// Campaign 15 L4: performance budgets for a compiled site, measured under controlled mobile
// conditions (Lighthouse's DevTools mobile preset: Slow 4G and a 4x CPU slowdown) and recorded as
// qualification evidence. Enforcement is config/performance-budgets.json `enforcement`, advisory
// until ADR-0025's calibration criterion is met; a breach is always recorded, and refuses a release
// only once enforcement is "blocking".
//
// scripts/c15/performance-budgets.ts takes the measurement. Byte budgets are the gzip size of every
// built file a route requested, computed from the built bytes, plus what other hosts sent; timings
// are lab values for these conditions, not field data. A metric that could not be measured is
// not_run, never pass.

import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";

export const PERFORMANCE_BUDGETS_SCHEMA = "website-bot.performance-budgets/v1";
export const PERFORMANCE_REPORT_SCHEMA = "website-bot.performance-report/v1";
export const DEFAULT_BUDGETS_PATH = "config/performance-budgets.json";

export type Enforcement = "advisory" | "blocking";

export interface BudgetConfig {
  schema: typeof PERFORMANCE_BUDGETS_SCHEMA;
  decision: string;
  enforcement: Enforcement;
  conditions: {
    name: string;
    source: string;
    viewport: { width: number; height: number; device_scale_factor: number };
    request_latency_ms: number;
    download_kbps: number;
    upload_kbps: number;
    cpu_slowdown: number;
    settle_ms_after_load: number;
  };
  budgets: {
    lcp_ms: number;
    cls: number;
    total_blocking_time_ms: number;
    initial_js_bytes: number;
    page_bytes: number;
    content_without_js_ratio: number;
  };
  blocking_requires: { calibrated_sites: number; runs_per_site: number };
}

export type BudgetMetric = keyof BudgetConfig["budgets"];

const BUDGET_METRICS = [
  "lcp_ms",
  "cls",
  "total_blocking_time_ms",
  "initial_js_bytes",
  "page_bytes",
  "content_without_js_ratio",
] as const satisfies readonly BudgetMetric[];

/** Lower is better for every metric except the no-JavaScript content ratio. */
const HIGHER_IS_BETTER: ReadonlySet<BudgetMetric> = new Set(["content_without_js_ratio"]);

/**
 * One file a route requested: a built file by its dist-relative path at its transfer size, or a
 * file from another host by origin and path at the size that host sent (null when unsized).
 */
export interface RequestedFile {
  file: string;
  bytes: number | null;
  /** How many of the measured runs requested it; a file every run requested has the run count. */
  runs: number;
}

export interface RouteMeasurement {
  route: string;
  /** null where the metric could not be measured on this route. */
  metrics: Record<BudgetMetric, number | null>;
  lcp_element?: string | null;
  /**
   * Every file the measured runs requested, largest first. When every run requested the same
   * files, their bytes sum to `page_bytes`. Absent on a route that could not be measured.
   */
  files?: RequestedFile[];
  detail?: string;
}

export interface BudgetRow {
  route: string;
  metric: BudgetMetric;
  value: number | null;
  limit: number;
  status: "pass" | "breach" | "not_run";
}

export interface PerformanceReport {
  schema: typeof PERFORMANCE_REPORT_SCHEMA;
  status: "PASS" | "BREACH" | "NOT_RUN";
  enforcement: Enforcement;
  /** True only when enforcement is blocking and a budget is breached or not run. */
  refuses_release: boolean;
  conditions: BudgetConfig["conditions"];
  budgets: BudgetConfig["budgets"];
  note: string;
  rows: BudgetRow[];
  routes: RouteMeasurement[];
}

export function loadBudgetConfig(path: string = DEFAULT_BUDGETS_PATH): BudgetConfig {
  const config = JSON.parse(readFileSync(path, "utf8")) as BudgetConfig;
  if (config.schema !== PERFORMANCE_BUDGETS_SCHEMA)
    throw new Error(`${path}: schema must be ${PERFORMANCE_BUDGETS_SCHEMA}`);
  if (config.enforcement !== "advisory" && config.enforcement !== "blocking")
    throw new Error(`${path}: enforcement must be advisory or blocking`);
  for (const metric of BUDGET_METRICS) {
    const limit: unknown = config.budgets?.[metric];
    if (limit === undefined) throw new Error(`${path}: budget ${metric} is missing`);
    if (typeof limit !== "number" || !Number.isFinite(limit) || limit < 0)
      throw new Error(`${path}: budget ${metric} must be a non-negative number`);
  }
  for (const metric of Object.keys(config.budgets))
    if (!(BUDGET_METRICS as readonly string[]).includes(metric))
      throw new Error(`${path}: budget ${metric} is not a measured metric`);
  return config;
}

/** A route that could not be measured: every metric is not_run, for the stated reason. */
export function notRunRoute(route: string, detail: string): RouteMeasurement {
  return {
    route,
    metrics: {
      lcp_ms: null,
      cls: null,
      total_blocking_time_ms: null,
      initial_js_bytes: null,
      page_bytes: null,
      content_without_js_ratio: null,
    },
    lcp_element: null,
    detail,
  };
}

export function evaluateBudgets(
  config: BudgetConfig,
  routes: RouteMeasurement[],
): PerformanceReport {
  const rows: BudgetRow[] = routes.flatMap((route) =>
    BUDGET_METRICS.map((metric) => {
      const limit = config.budgets[metric];
      const value = route.metrics[metric];
      const status: BudgetRow["status"] =
        value === null || !Number.isFinite(value)
          ? "not_run"
          : (HIGHER_IS_BETTER.has(metric) ? value >= limit : value <= limit)
            ? "pass"
            : "breach";
      return { route: route.route, metric, value, limit, status };
    }),
  );
  const status: PerformanceReport["status"] =
    rows.length === 0 || rows.some((row) => row.status === "not_run")
      ? "NOT_RUN"
      : rows.some((row) => row.status === "breach")
        ? "BREACH"
        : "PASS";
  return {
    schema: PERFORMANCE_REPORT_SCHEMA,
    status,
    enforcement: config.enforcement,
    refuses_release: config.enforcement === "blocking" && status !== "PASS",
    conditions: config.conditions,
    budgets: config.budgets,
    note: "Lab measurement in headless Chromium under the named mobile conditions against a loopback server that gzips text. Not field data. Byte figures are the gzip size of each requested built file and inline script, plus what other hosts sent.",
    rows,
    routes,
  };
}

/** A change below this share of the earlier figure is what repeated runs of one site show. */
const WORSE_BY = 0.1;

export interface WorsenedMetric {
  route: string;
  metric: BudgetMetric;
  before: number;
  now: number;
}

/** What got worse by a tenth or more on the pages both measurements have. Never a verdict. */
export function worsened(before: RouteMeasurement[], now: RouteMeasurement[]): WorsenedMetric[] {
  const earlier = new Map(before.map((route) => [route.route, route.metrics]));
  return now.flatMap(({ route, metrics }) =>
    BUDGET_METRICS.flatMap((metric) => {
      const was = earlier.get(route)?.[metric] ?? null;
      const is = metrics[metric];
      if (was === null || is === null) return [];
      const rise = HIGHER_IS_BETTER.has(metric) ? was - is : is - was;
      return rise > 0 && rise >= was * WORSE_BY ? [{ route, metric, before: was, now: is }] : [];
    }),
  );
}

const COMPRESSIBLE = new Set([".html", ".css", ".js", ".mjs", ".svg", ".json", ".xml", ".txt"]);

/** Whether a built file is text, which a visitor receives compressed. */
export function isCompressible(file: string): boolean {
  return COMPRESSIBLE.has(extname(file).toLowerCase());
}

/** The bytes a visitor transfers for one built file: gzip for text, the file itself otherwise. */
export function transferBytes(distDir: string, file: string): number {
  const bytes = readFileSync(join(distDir, file));
  return isCompressible(file) ? gzipSync(bytes, { level: 9 }).length : bytes.length;
}

/** Words of visible text, normalised, for the with- and without-JavaScript comparison. */
export function textWords(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The share of the JavaScript-rendered words that are present without JavaScript (0..1). */
export function contentWithoutJsRatio(withJs: string, withoutJs: string): number {
  const rendered = textWords(withJs);
  if (rendered.length === 0) return 1;
  const available = new Map<string, number>();
  for (const word of textWords(withoutJs)) available.set(word, (available.get(word) ?? 0) + 1);
  let present = 0;
  for (const word of rendered) {
    const left = available.get(word) ?? 0;
    if (left > 0) {
      present += 1;
      available.set(word, left - 1);
    }
  }
  return Number((present / rendered.length).toFixed(4));
}

/** Total blocking time from long-task durations: each task's time beyond 50 ms. */
export function totalBlockingTime(longTasks: readonly number[]): number {
  return Number(
    longTasks.reduce((sum, duration) => sum + Math.max(0, duration - 50), 0).toFixed(1),
  );
}
