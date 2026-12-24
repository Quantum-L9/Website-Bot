// L9_META: layer=stage, role=performance_budget, status=active, version=1.1.0
//
// Campaign 15 L6: every proof build measures its built dist/ under ADR-0025's mobile conditions
// and records the budget verdict beside the discoverability report, bound to the build proof's
// dist digest. The measurement is reused, not repeated, when the same dist was already measured
// under the same conditions (same throttling preset, measurement procedure and Playwright). Budgets
// and enforcement are applied afresh to a reused measurement, so changing a budget never needs a
// new measurement: the stage therefore runs again on every resume. Only a complete measurement is
// kept for reuse. A measurement that cannot be taken is recorded as NOT_RUN with its reason; like a
// breach, it refuses the build only under blocking enforcement.
//
// Each route is measured as often as calibration measures it, and judged on the medians: one slow
// run on a busy machine must not refuse a site that calibration would pass. Every page of the dist
// is judged, so a page the measurement left out is a page not measured. The report also names what
// got worse since the client's last measured build. That is evidence for a person, not a second
// verdict: the budgets alone decide.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientPersistentAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import {
  canonicalJson,
  sanitizeEvidenceText,
  sha256Text,
} from "../pipeline/evidence/EvidenceCanonicalizer.js";
import { PERFORMANCE_REPORT_FILE } from "../pipeline/evidence/Qualification.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import {
  type BudgetConfig,
  evaluateBudgets,
  loadBudgetConfig,
  notRunRoute,
  type RouteMeasurement,
  worsened,
} from "../validation/performance-budgets.js";
import { measureRoutes, PERFORMANCE_MEASURE_VERSION } from "../validation/performance-measure.js";
import { discoverRoutes } from "../validation/site-quality/extract-page.js";

const logger = createModuleLogger("stage:performance-budget");

type Measure = (options: {
  distDir: string;
  config: BudgetConfig;
  runs: number;
}) => Promise<RouteMeasurement[]>;

function playwrightVersion(): string {
  try {
    return (createRequire(import.meta.url)("playwright/package.json") as { version: string })
      .version;
  } catch {
    return "unknown";
  }
}

/** What a measurement depends on besides the dist: conditions, procedure, runs and browser driver. */
export function measurementConditionsDigest(config: BudgetConfig): string {
  return sha256Text(
    canonicalJson({
      conditions: config.conditions,
      measure: PERFORMANCE_MEASURE_VERSION,
      runs: config.blocking_requires.runs_per_site,
      playwright: playwrightVersion(),
    }),
  );
}

/**
 * Every metric of every route was measured, with the files each route requested: the only
 * measurement worth keeping. A kept measurement from before the file list is taken again.
 */
export function isComplete(routes: RouteMeasurement[]): boolean {
  return (
    routes.length > 0 &&
    routes.every(
      (route) =>
        Object.values(route.metrics).every((value) => value !== null && Number.isFinite(value)) &&
        Array.isArray(route.files) &&
        route.files.length > 0,
    )
  );
}

/** The kept measurement of these bytes under these conditions; anything unreadable is a miss. */
function readMeasurement(
  path: string,
  distDigest: string,
  conditionsDigest: string,
): RouteMeasurement[] | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const cached = JSON.parse(readFileSync(path, "utf8")) as {
      dist_digest?: string;
      conditions_digest?: string;
      routes?: RouteMeasurement[];
    };
    return cached.dist_digest === distDigest &&
      cached.conditions_digest === conditionsDigest &&
      Array.isArray(cached.routes) &&
      isComplete(cached.routes)
      ? cached.routes
      : undefined;
  } catch (error) {
    logger.warn({ path, error: String(error) }, "Unreadable performance measurement; measuring");
    return undefined;
  }
}

/** The measurements, with every page of the dist that has none recorded as not measured. */
function everyPage(distDir: string, routes: RouteMeasurement[]): RouteMeasurement[] {
  const measured = new Set(routes.map(({ route }) => route));
  const missing = discoverRoutes(distDir).filter((route) => !measured.has(route));
  return [...routes, ...missing.map((route) => notRunRoute(route, "the page was not measured"))];
}

/** The client's newest kept measurement of other bytes under these conditions. */
function previousMeasurement(
  directory: string,
  distDigest: string,
  conditionsDigest: string,
): { dist_digest: string; measured_at: string; routes: RouteMeasurement[] } | undefined {
  if (!existsSync(directory)) return undefined;
  const kept = readdirSync(directory)
    .filter((name) => name.endsWith(`.${conditionsDigest}.json`) && !name.startsWith(distDigest))
    .flatMap((name) => {
      const digest = name.slice(0, name.indexOf("."));
      const path = join(directory, name);
      const routes = readMeasurement(path, digest, conditionsDigest);
      if (!routes) return [];
      const { measured_at } = JSON.parse(readFileSync(path, "utf8")) as { measured_at?: string };
      return measured_at ? [{ dist_digest: digest, measured_at, routes }] : [];
    });
  return kept.sort((a, b) => b.measured_at.localeCompare(a.measured_at))[0];
}

function keepMeasurement(path: string, value: object): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, path);
}

export class PerformanceBudgetStage implements Stage {
  name = "performance-budget";
  version = "1.4.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["build" as const],
    outputs: (_ctx: BuildContext) => [],
    resumable: false,
    externalMutation: false,
  };

  constructor(
    private readonly measure: Measure = measureRoutes,
    private readonly loadConfig: () => BudgetConfig = () => loadBudgetConfig(),
  ) {}

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      logger.info("[dry-run] Would measure the built site against the performance budgets");
      return;
    }
    const build = await ctx.evidenceStore.readBuild();
    if (!build)
      throw new BuildError(
        "EVIDENCE_ARTIFACT_MISSING",
        "performance-budget requires persisted build evidence",
      );
    const config = this.loadConfig();
    const distDigest = build.value.distDigest;
    const conditionsDigest = measurementConditionsDigest(config);
    const kept = join(clientPersistentAssetRoot(ctx), "performance");
    const cachePath = join(kept, `${distDigest}.${conditionsDigest}.json`);
    const runs = config.blocking_requires.runs_per_site;
    let routes = readMeasurement(cachePath, distDigest, conditionsDigest);
    const reused = routes !== undefined;
    let measurementError: string | undefined;
    if (!routes) {
      try {
        routes = everyPage(
          build.value.distDir,
          await this.measure({ distDir: build.value.distDir, config, runs }),
        );
        if (isComplete(routes))
          keepMeasurement(cachePath, {
            dist_digest: distDigest,
            conditions_digest: conditionsDigest,
            measured_at: new Date().toISOString(),
            routes,
          });
      } catch (error) {
        measurementError = sanitizeEvidenceText(
          error instanceof Error ? error.message : String(error),
        );
        routes = [];
      }
    }
    const previous = previousMeasurement(kept, distDigest, conditionsDigest);
    const report = {
      ...evaluateBudgets(config, routes),
      runs,
      dist_digest: distDigest,
      conditions_digest: conditionsDigest,
      reused,
      ...(measurementError ? { measurement_error: measurementError } : {}),
      ...(previous
        ? {
            worse_than_previous: {
              dist_digest: previous.dist_digest,
              measured_at: previous.measured_at,
              rows: worsened(previous.routes, routes),
            },
          }
        : {}),
    };
    const reportPath = resolve(ctx.evidenceStore.rootDir, PERFORMANCE_REPORT_FILE);
    mkdirSync(ctx.evidenceStore.rootDir, { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    if (report.refuses_release)
      throw new BuildError(
        "PERFORMANCE_BUDGET_FAILED",
        `performance budgets ${report.status} under blocking enforcement (report: ${reportPath}): ${
          measurementError ??
          report.rows
            .filter((row) => row.status !== "pass")
            .slice(0, 8)
            .map(
              (row) =>
                `${row.route} ${row.metric}=${row.value ?? "not measured"} (limit ${row.limit})`,
            )
            .join("; ")
        }`,
        false,
        { reportPath },
      );
    logger.info(
      {
        reportPath,
        status: report.status,
        enforcement: report.enforcement,
        reused,
        measurementError,
        worse: report.worse_than_previous?.rows,
      },
      "Performance budgets recorded",
    );
  }
}
