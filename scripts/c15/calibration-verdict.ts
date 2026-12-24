// L9_META: layer=script, role=c15_calibration_verdict, status=active, version=1.2.0
//
// Campaign 15 L6: ADR-0025's calibration criterion, applied to measured performance reports. The
// budgets may move from advisory to blocking only when at least `blocking_requires.calibrated_sites`
// representative compiled sites were each measured `blocking_requires.runs_per_site` times
// (timings are medians) and every site met every budget. Reports are compared like with like: a
// set whose reports differ in measurement procedure, conditions or Playwright, or that does not
// say which procedure measured it, does not meet the criterion. The verdict records each site's
// environment (browser build, CPU count, load average). It is evidence for the operator; this
// script never changes config/performance-budgets.json.
//
//   npx tsx scripts/c15/calibration-verdict.ts --out <json> [--markdown <md>] <report.json>...
import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { canonicalJson } from "../../src/pipeline/evidence/EvidenceCanonicalizer.js";
import {
  type BudgetConfig,
  loadBudgetConfig,
  type PerformanceReport,
} from "../../src/validation/performance-budgets.js";

/** A measured report as scripts/c15/performance-budgets.ts writes it. */
export type MeasuredReport = PerformanceReport & {
  measure_version?: string;
  /** Measured with the analytics a production release carries. */
  analytics?: boolean;
  environment?: { browser?: string; playwright?: string; [key: string]: unknown };
};

export interface CalibrationVerdict {
  schema: "website-bot.performance-calibration/v1";
  criterion: string;
  met: boolean;
  enforcement_now: BudgetConfig["enforcement"];
  recommendation: "may_become_blocking" | "stays_advisory";
  /** The one procedure every report was measured with; null when they differ or one is unnamed. */
  measure_version: string | null;
  /** True when every site was measured with the analytics a production release carries. */
  analytics: boolean;
  sites: Array<{
    site: string;
    runs: number;
    status: PerformanceReport["status"];
    measure_version: string | null;
    environment: MeasuredReport["environment"] | null;
    breaches: string[];
    not_run: string[];
  }>;
  reasons: string[];
}

/** The sites grouped by the value they share, for a reason that names who differs. */
function differing(values: Array<{ site: string; value: string }>): string | null {
  const groups = new Map<string, string[]>();
  for (const { site, value } of values) groups.set(value, [...(groups.get(value) ?? []), site]);
  if (groups.size < 2) return null;
  return [...groups].map(([value, sites]) => `${value} (${sites.join(", ")})`).join(" vs ");
}

export function calibrationVerdict(
  config: BudgetConfig,
  reports: Array<{ site: string; runs: number; report: MeasuredReport }>,
): CalibrationVerdict {
  const { calibrated_sites: needSites, runs_per_site: needRuns } = config.blocking_requires;
  const sites = reports.map(({ site, runs, report }) => ({
    site,
    runs,
    status: report.status,
    measure_version: report.measure_version ?? null,
    environment: report.environment ?? null,
    breaches: report.rows
      .filter((row) => row.status === "breach")
      .map((row) => `${row.route} ${row.metric}=${row.value} (limit ${row.limit})`),
    not_run: report.rows
      .filter((row) => row.status === "not_run")
      .map((row) => `${row.route} ${row.metric}`),
  }));
  const reasons: string[] = [];
  for (const site of sites)
    if (!site.measure_version)
      reasons.push(`${site.site}: the report names no measure_version, so it cannot be compared`);
  const procedures = differing(
    sites.map((site) => ({ site: site.site, value: site.measure_version ?? "unnamed" })),
  );
  if (procedures)
    reasons.push(`the reports were measured with different procedures: ${procedures}`);
  const conditions = differing(
    reports.map(({ site, report }) => ({ site, value: canonicalJson(report.conditions) })),
  );
  if (conditions)
    reasons.push(`the reports were measured under different conditions: ${conditions}`);
  const shipped = differing(
    reports.map(({ site, report }) => ({
      site,
      value: report.analytics ? "with analytics" : "without analytics",
    })),
  );
  if (shipped) reasons.push(`the reports measured different deliveries: ${shipped}`);
  const drivers = differing(
    sites
      .filter((site) => site.environment?.playwright)
      .map((site) => ({ site: site.site, value: `playwright ${site.environment?.playwright}` })),
  );
  if (drivers) reasons.push(`the reports were measured with different Playwright: ${drivers}`);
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
    measure_version:
      !procedures && sites.every((site) => site.measure_version)
        ? (sites[0]?.measure_version ?? null)
        : null,
    analytics: reports.length > 0 && reports.every(({ report }) => report.analytics === true),
    sites,
    reasons,
  };
}

/** The verdict as a Markdown summary: the criterion, its reasons and one row per site. */
export function calibrationMarkdown(
  verdict: CalibrationVerdict,
  reports: ReadonlyArray<{ site: string; report: MeasuredReport }>,
): string {
  const worst = (report: MeasuredReport, metric: "lcp_ms" | "page_bytes") =>
    Math.max(...report.routes.map((route) => route.metrics[metric] ?? -1));
  const lines = [
    "### Performance budget calibration",
    "",
    `Criterion ${verdict.met ? "met" : "not met"}: ${verdict.recommendation} (enforcement now ${verdict.enforcement_now}, measurement ${verdict.measure_version ?? "mixed or unnamed"}, ${verdict.analytics ? "with" : "without"} the analytics a production release carries).`,
    "",
    ...verdict.reasons.map((reason) => `- ${reason}`),
    ...(verdict.reasons.length > 0 ? [""] : []),
    "| Site | Runs | Verdict | Worst LCP (ms) | Heaviest page (bytes) | Browser | Load before (1 min) |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const site of verdict.sites) {
    const report = reports.find((entry) => entry.site === site.site)?.report;
    const load = (site.environment?.load_average as { before?: number[] } | undefined)?.before?.[0];
    lines.push(
      `| ${site.site} | ${site.runs} | ${site.status} | ${report ? worst(report, "lcp_ms") : "?"} | ${report ? worst(report, "page_bytes") : "?"} | ${site.environment?.browser ?? "?"} | ${load ?? "?"} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { out: { type: "string" }, markdown: { type: "string" } },
    allowPositionals: true,
  });
  if (!values.out || positionals.length === 0)
    throw new Error("usage: --out <json> [--markdown <md>] <report.json>...");
  const reports = positionals.map((path) => {
    const report = JSON.parse(readFileSync(path, "utf8")) as MeasuredReport & { runs?: number };
    return { site: basename(path, ".json"), runs: report.runs ?? 1, report };
  });
  const verdict = calibrationVerdict(loadBudgetConfig(), reports);
  writeFileSync(resolve(values.out), `${JSON.stringify(verdict, null, 2)}\n`);
  if (values.markdown)
    writeFileSync(resolve(values.markdown), calibrationMarkdown(verdict, reports));
  console.log(
    `${values.out}: criterion ${verdict.met ? "met" : "not met"} (${verdict.recommendation})`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
