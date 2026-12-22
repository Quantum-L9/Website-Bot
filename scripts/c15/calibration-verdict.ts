// L9_META: layer=script, role=c15_calibration_verdict, status=active, version=1.0.0
//
// Campaign 15 L6: ADR-0025's calibration criterion, applied to measured performance reports. The
// budgets may move from advisory to blocking only when at least `blocking_requires.calibrated_sites`
// representative compiled sites were each measured `blocking_requires.runs_per_site` times
// (timings are medians) and every site met every budget. The verdict is evidence for the operator;
// this script never changes config/performance-budgets.json.
//
//   npx tsx scripts/c15/calibration-verdict.ts --out <json> <report.json>...
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  type BudgetConfig,
  loadBudgetConfig,
  type PerformanceReport,
} from "../../src/validation/performance-budgets.js";

export interface CalibrationVerdict {
  schema: "website-bot.performance-calibration/v1";
  criterion: string;
  met: boolean;
  enforcement_now: BudgetConfig["enforcement"];
  recommendation: "may_become_blocking" | "stays_advisory";
  sites: Array<{
    site: string;
    runs: number;
    status: PerformanceReport["status"];
    breaches: string[];
    not_run: string[];
  }>;
  reasons: string[];
}

export function calibrationVerdict(
  config: BudgetConfig,
  reports: Array<{ site: string; runs: number; report: PerformanceReport }>,
): CalibrationVerdict {
  const { calibrated_sites: needSites, runs_per_site: needRuns } = config.blocking_requires;
  const sites = reports.map(({ site, runs, report }) => ({
    site,
    runs,
    status: report.status,
    breaches: report.rows
      .filter((row) => row.status === "breach")
      .map((row) => `${row.route} ${row.metric}=${row.value} (limit ${row.limit})`),
    not_run: report.rows
      .filter((row) => row.status === "not_run")
      .map((row) => `${row.route} ${row.metric}`),
  }));
  const reasons: string[] = [];
  const counted = sites.filter((site) => site.runs >= needRuns);
  if (counted.length < needSites)
    reasons.push(`${counted.length} site(s) measured ${needRuns}+ times; ${needSites} required`);
  for (const site of counted)
    if (site.status !== "PASS")
      reasons.push(
        `${site.site}: ${site.status} (${[...site.breaches, ...site.not_run].join("; ")})`,
      );
  const met = reasons.length === 0;
  return {
    schema: "website-bot.performance-calibration/v1",
    criterion: `ADR-0025 Decision 5: at least ${needSites} sites, each measured ${needRuns} times (median timings), every budget met`,
    met,
    enforcement_now: config.enforcement,
    recommendation: met ? "may_become_blocking" : "stays_advisory",
    sites,
    reasons,
  };
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { out: { type: "string" } },
    allowPositionals: true,
  });
  if (!values.out || positionals.length === 0)
    throw new Error("usage: --out <json> <report.json>...");
  const reports = positionals.map((path) => {
    const report = JSON.parse(readFileSync(path, "utf8")) as PerformanceReport & { runs?: number };
    return { site: basename(path, ".json"), runs: report.runs ?? 1, report };
  });
  const verdict = calibrationVerdict(loadBudgetConfig(), reports);
  writeFileSync(resolve(values.out), `${JSON.stringify(verdict, null, 2)}\n`);
  console.log(
    `${values.out}: criterion ${verdict.met ? "met" : "not met"} (${verdict.recommendation})`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
