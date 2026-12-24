// L9_META: layer=stage, role=performance_budget, status=active, version=1.0.0
//
// Campaign 15 L6: every proof build measures its built dist/ under ADR-0025's mobile conditions
// and records the budget verdict beside the discoverability report, bound to the build proof's
// dist digest. The measurement is reused, not repeated, when the same dist was already measured
// under the same conditions (same throttling preset, measurement procedure and Playwright). Budgets
// and enforcement are applied afresh to a reused measurement, so changing a budget never needs a
// new measurement: the stage therefore runs again on every resume. Only a complete measurement is
// kept for reuse. A measurement that cannot be taken is recorded as NOT_RUN with its reason; like a
// breach, it refuses the build only under blocking enforcement.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
  type RouteMeasurement,
} from "../validation/performance-budgets.js";
import { measureRoutes, PERFORMANCE_MEASURE_VERSION } from "../validation/performance-measure.js";

const logger = createModuleLogger("stage:performance-budget");

type Measure = (options: { distDir: string; config: BudgetConfig }) => Promise<RouteMeasurement[]>;

function playwrightVersion(): string {
  try {
    return (createRequire(import.meta.url)("playwright/package.json") as { version: string })
      .version;
  } catch {
    return "unknown";
  }
}

/** What a measurement depends on besides the dist: conditions, procedure and browser driver. */
export function measurementConditionsDigest(config: BudgetConfig): string {
  return sha256Text(
    canonicalJson({
      conditions: config.conditions,
      measure: PERFORMANCE_MEASURE_VERSION,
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

function keepMeasurement(path: string, value: object): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, path);
}

export class PerformanceBudgetStage implements Stage {
  name = "performance-budget";
  version = "1.3.0";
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
    const cachePath = join(
      clientPersistentAssetRoot(ctx),
      "performance",
      `${distDigest}.${conditionsDigest}.json`,
    );
    let routes = readMeasurement(cachePath, distDigest, conditionsDigest);
    const reused = routes !== undefined;
    let measurementError: string | undefined;
    if (!routes) {
      try {
        routes = await this.measure({ distDir: build.value.distDir, config });
        if (isComplete(routes))
          keepMeasurement(cachePath, {
            dist_digest: distDigest,
            conditions_digest: conditionsDigest,
            routes,
          });
      } catch (error) {
        measurementError = sanitizeEvidenceText(
          error instanceof Error ? error.message : String(error),
        );
        routes = [];
      }
    }
    const report = {
      ...evaluateBudgets(config, routes),
      dist_digest: distDigest,
      conditions_digest: conditionsDigest,
      reused,
      ...(measurementError ? { measurement_error: measurementError } : {}),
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
      },
      "Performance budgets recorded",
    );
  }
}
