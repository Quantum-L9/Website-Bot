// L9_META: layer=script, role=c15_performance_budgets, status=active, version=1.1.0
//
// Campaign 15 L4: measure a compiled site under controlled mobile conditions and judge it against
// config/performance-budgets.json (ADR-0025). Every route is loaded in headless Chromium through a
// CDP session that applies the configured network and CPU throttling; the W6 harness's own vitals
// observers record LCP and layout shifts, a long-task observer gives total blocking time (the lab
// proxy for INP, which needs real interaction). The loopback server gzips the files whose gzip size
// is counted, so the timings and the byte figures describe the same delivery. A second,
// JavaScript-disabled load checks that the page's text needs no script and sizes the inline scripts.
//
//   npx tsx scripts/c15/performance-budgets.ts (--realized <tree> | --dist <dir>) --out <json>
//     [--runs 3] [--budgets <json>] [--navigation-timeout-ms 120000]
//
// It exits 0 under advisory enforcement whatever the verdict, and 1 when enforcement is blocking
// and the verdict is not PASS. A route that cannot be loaded is not_run in the report, not an
// error. The report is evidence: nothing here relaxes a budget. It also records the machine it
// was measured on (browser build, Playwright, CPU count and load average before and after), so a
// calibration can say where its timings come from and compare like with like (ADR-0025).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, loadavg, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { loadBudgetConfig } from "../../src/validation/performance-budgets.js";
import {
  measurePerformance,
  measureRoutes,
  PERFORMANCE_MEASURE_VERSION,
  serveCompressed,
} from "../../src/validation/performance-measure.js";

export { measurePerformance, measureRoutes, PERFORMANCE_MEASURE_VERSION, serveCompressed };

/** Where a measurement was taken, as the calibration record names it. */
export interface MeasurementEnvironment {
  browser: string;
  playwright: string;
  cpus: number;
  /** os.loadavg() (1, 5 and 15 minutes) when measuring started and when it ended. */
  load_average: { before: number[]; after: number[] };
}

const loadAverage = (): number[] => loadavg().map((value) => Number(value.toFixed(2)));

async function browserBuild(): Promise<string> {
  const browser = await chromium.launch({ headless: true });
  try {
    return `chromium ${browser.version()}`;
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      realized: { type: "string" },
      dist: { type: "string" },
      out: { type: "string" },
      runs: { type: "string" },
      budgets: { type: "string" },
      "navigation-timeout-ms": { type: "string" },
    },
  });
  if (!values.out || (!values.realized && !values.dist))
    throw new Error(
      "usage: (--realized <tree> | --dist <dir>) --out <json> [--runs N] [--budgets <json>] [--navigation-timeout-ms N]",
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
    const timeout = values["navigation-timeout-ms"];
    const before = loadAverage();
    const report = await measurePerformance({
      distDir,
      config,
      runs: Number(values.runs ?? 1),
      ...(timeout ? { navigationTimeoutMs: Number(timeout) } : {}),
    });
    mkdirSync(dirname(resolve(values.out)), { recursive: true });
    writeFileSync(
      resolve(values.out),
      `${JSON.stringify(
        {
          ...report,
          source: values.realized ?? values.dist,
          measure_version: PERFORMANCE_MEASURE_VERSION,
          runs: Number(values.runs ?? 1),
          environment: {
            browser: await browserBuild(),
            playwright: (
              createRequire(import.meta.url)("playwright/package.json") as { version: string }
            ).version,
            cpus: cpus().length,
            load_average: { before, after: loadAverage() },
          } satisfies MeasurementEnvironment,
        },
        null,
        2,
      )}\n`,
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
