// L9_META: layer=stage, role=performance_budget, status=active, version=1.0.0
//
// Campaign 15 L6: every proof build measures its built dist/ under ADR-0025's mobile conditions
// and records the budget verdict beside the discoverability report, bound to the build proof's
// dist digest. The measurement is reused, not repeated, when the same dist was already measured
// under the same conditions (same throttling preset, measurement procedure and Playwright). Budgets
// and enforcement are applied afresh to a reused measurement, so changing a budget never needs a
// new measurement. A breach refuses the build only under blocking enforcement.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientPersistentAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { canonicalJson, sha256Text } from "../pipeline/evidence/EvidenceCanonicalizer.js";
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

export class PerformanceBudgetStage implements Stage {
  name = "performance-budget";
  version = "1.0.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["build" as const],
    outputs: (_ctx: BuildContext) => [],
    resumable: true,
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
    let routes: RouteMeasurement[] | undefined;
    let reused = false;
    if (existsSync(cachePath)) {
      const cached = JSON.parse(readFileSync(cachePath, "utf8")) as {
        dist_digest?: string;
        conditions_digest?: string;
        routes?: RouteMeasurement[];
      };
      if (
        cached.dist_digest === distDigest &&
        cached.conditions_digest === conditionsDigest &&
        Array.isArray(cached.routes)
      ) {
        routes = cached.routes;
        reused = true;
      }
    }
    if (!routes) {
      try {
        routes = await this.measure({ distDir: build.value.distDir, config });
      } catch (error) {
        throw new BuildError(
          "PERFORMANCE_BUDGET_FAILED",
          `performance could not be measured: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      mkdirSync(join(clientPersistentAssetRoot(ctx), "performance"), { recursive: true });
      writeFileSync(
        cachePath,
        `${JSON.stringify({ dist_digest: distDigest, conditions_digest: conditionsDigest, routes }, null, 2)}\n`,
      );
    }
    const report = {
      ...evaluateBudgets(config, routes),
      dist_digest: distDigest,
      conditions_digest: conditionsDigest,
      reused,
    };
    const reportPath = resolve(ctx.evidenceStore.rootDir, PERFORMANCE_REPORT_FILE);
    mkdirSync(ctx.evidenceStore.rootDir, { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    if (report.refuses_release)
      throw new BuildError(
        "PERFORMANCE_BUDGET_FAILED",
        `performance budgets ${report.status} under blocking enforcement (report: ${reportPath}): ${report.rows
          .filter((row) => row.status !== "pass")
          .slice(0, 8)
          .map(
            (row) =>
              `${row.route} ${row.metric}=${row.value ?? "not measured"} (limit ${row.limit})`,
          )
          .join("; ")}`,
        false,
        { reportPath },
      );
    logger.info(
      { reportPath, status: report.status, enforcement: report.enforcement, reused },
      "Performance budgets recorded",
    );
  }
}
