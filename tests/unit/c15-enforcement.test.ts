// L9_META: layer=test, role=c15_performance_enforcement, status=active, version=1.0.0
//
// What must hold before the performance budgets may block (ADR-0025): under blocking enforcement
// a release is refused for a breach, a metric or page that was not measured, a missing report and
// a report of another dist; one slow run refuses nothing; and the budgets alone decide.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { calibrationMarkdown, calibrationVerdict } from "../../scripts/c15/calibration-verdict.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  PERFORMANCE_REPORT_FILE,
  qualificationRecord,
} from "../../src/pipeline/evidence/Qualification.js";
import { PerformanceBudgetStage } from "../../src/stages/PerformanceBudgetStage.js";
import { qualificationRefusals } from "../../src/stages/ReleaseReceiptFinalizerStage.js";
import {
  type BudgetConfig,
  evaluateBudgets,
  loadBudgetConfig,
  type RouteMeasurement,
  worsened,
} from "../../src/validation/performance-budgets.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
  persistFixtureBuildProof,
} from "../helpers/siteFactoryFixture.js";

const blocking = (): BudgetConfig => ({ ...loadBudgetConfig(), enforcement: "blocking" });

const page = (
  route: string,
  overrides: Partial<RouteMeasurement["metrics"]> = {},
): RouteMeasurement => ({
  route,
  metrics: {
    lcp_ms: 900,
    cls: 0,
    total_blocking_time_ms: 0,
    initial_js_bytes: 9_000,
    page_bytes: 90_000,
    content_without_js_ratio: 1,
    ...overrides,
  },
  files: [{ file: "index.html", bytes: 90_000, runs: 3 }],
});

let ctx: BuildContext;
const cache = () => resolve("build", "assets", ctx.clientId, "_cache", "performance");
const reportPath = () => resolve(ctx.evidenceStore.rootDir, PERFORMANCE_REPORT_FILE);
const report = () => JSON.parse(readFileSync(reportPath(), "utf8"));
const distOf = async () => (await ctx.evidenceStore.readBuild())?.value;
const refusal = async (run: Promise<void>): Promise<string> => {
  const error = await run.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  assert.ok(error instanceof BuildError, "the build is refused");
  assert.equal(error.code, "PERFORMANCE_BUDGET_FAILED");
  assert.equal(report().refuses_release, true, "the refusal leaves its report");
  return error.message;
};

beforeEach(async () => {
  ctx = fixtureContext();
  const assembly = fixtureAssemblyManifest(ctx);
  await ctx.evidenceStore.writeAssembly(assembly);
  await persistFixtureBuildProof(ctx, assembly.sourceDigest);
  rmSync(cache(), { recursive: true, force: true });
});
afterEach(() => {
  rmSync(cache(), { recursive: true, force: true });
  cleanupContext(ctx);
});

test("blocking refuses a breach of every budget, and a metric that was not measured", async () => {
  const { budgets } = loadBudgetConfig();
  for (const metric of Object.keys(budgets) as Array<keyof typeof budgets>) {
    const past = metric === "content_without_js_ratio" ? 0.5 : budgets[metric] + 1;
    for (const [value, said] of [
      [past, String(past)],
      [null, "not measured"],
    ] as const) {
      rmSync(cache(), { recursive: true, force: true });
      const stage = new PerformanceBudgetStage(
        async () => [page("/", { [metric]: value })],
        blocking,
      );
      assert.match(await refusal(stage.run(ctx)), new RegExp(`/ ${metric}=${said} \\(limit`));
    }
  }
});

test("a budget met exactly passes, and zero is a measurement", async () => {
  const { budgets } = loadBudgetConfig();
  const atLimit = page("/", { ...budgets });
  const zero = page("/", { cls: 0, total_blocking_time_ms: 0, initial_js_bytes: 0 });
  assert.equal(evaluateBudgets(blocking(), [atLimit]).status, "PASS");
  assert.equal(evaluateBudgets(blocking(), [zero]).status, "PASS");
});

test("a page of the dist that the measurement left out refuses the release", async () => {
  const dist = (await distOf())?.distDir as string;
  mkdirSync(join(dist, "pricing"), { recursive: true });
  writeFileSync(join(dist, "pricing", "index.html"), "<!doctype html><title>Pricing</title>");
  const stage = new PerformanceBudgetStage(async () => [page("/")], blocking);
  assert.match(await refusal(stage.run(ctx)), /\/pricing lcp_ms=not measured/);
  assert.equal(existsSync(cache()), false, "an incomplete measurement is not kept");
});

test("each page is measured as often as calibration measures it, and older single runs are not reused", async () => {
  const runs: number[] = [];
  const measure = async (options: { runs: number }) => {
    runs.push(options.runs);
    return [page("/")];
  };
  await new PerformanceBudgetStage(measure, blocking).run(ctx);
  assert.deepEqual(runs, [loadBudgetConfig().blocking_requires.runs_per_site]);
  assert.equal(report().runs, 3);
  const once = (): BudgetConfig => ({
    ...blocking(),
    blocking_requires: { calibrated_sites: 3, runs_per_site: 1 },
  });
  await new PerformanceBudgetStage(measure, once).run(ctx);
  assert.deepEqual(runs, [3, 1], "a measurement with other runs is a new measurement");
});

test("production is refused without a report, and with a report of another dist", async () => {
  const distDigest = (await distOf())?.distDigest as string;
  const refusals = () =>
    qualificationRefusals(
      qualificationRecord({ distDigest, evidenceRoot: ctx.evidenceStore.rootDir }),
      true,
    ).filter((reason) => reason.includes("performance"));
  assert.deepEqual(refusals(), ["production release is not qualified: performance: no report"]);
  await new PerformanceBudgetStage(async () => [page("/")], blocking).run(ctx);
  assert.deepEqual(refusals(), []);
  writeFileSync(reportPath(), JSON.stringify({ ...report(), dist_digest: "f".repeat(64) }));
  assert.match(refusals()[0] ?? "", /measured dist ffffffffffff is not this release's/);
});

test("a kept measurement of another dist is never this build's, whatever its file is called", async () => {
  await new PerformanceBudgetStage(async () => [page("/")], blocking).run(ctx);
  const [name] = readdirSync(cache());
  const path = join(cache(), name as string);
  const kept = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...kept, dist_digest: "e".repeat(64) }));
  const slow = new PerformanceBudgetStage(async () => [page("/", { lcp_ms: 4000 })], blocking);
  assert.match(await refusal(slow.run(ctx)), /lcp_ms=4000/);
  assert.equal(report().reused, false);
});

test("the report names what got worse since the last measured build, and only the budgets decide", async () => {
  await new PerformanceBudgetStage(async () => [page("/", { lcp_ms: 1000 })], blocking).run(ctx);
  assert.equal(report().worse_than_previous, undefined, "nothing earlier to compare with");
  // The next build has other bytes: the first one's measurement stays as the previous one.
  const [name] = readdirSync(cache());
  const digest = report().dist_digest as string;
  const earlier = "d".repeat(64);
  const kept = JSON.parse(readFileSync(join(cache(), name as string), "utf8"));
  writeFileSync(
    join(cache(), (name as string).replace(digest, earlier)),
    JSON.stringify({ ...kept, dist_digest: earlier }),
  );
  rmSync(join(cache(), name as string));
  const slower = page("/", { lcp_ms: 1500, cls: 0.01, page_bytes: 91_000 });
  await new PerformanceBudgetStage(async () => [slower], blocking).run(ctx);
  assert.equal(report().status, "PASS");
  assert.equal(report().refuses_release, false);
  assert.deepEqual(report().worse_than_previous.dist_digest, earlier);
  assert.deepEqual(report().worse_than_previous.rows, [
    { route: "/", metric: "lcp_ms", before: 1000, now: 1500 },
    { route: "/", metric: "cls", before: 0, now: 0.01 },
  ]);
});

test("worse means by a tenth, in the metric's own direction, on pages both have", () => {
  const before = [page("/", { lcp_ms: 1000 }), page("/gone")];
  assert.deepEqual(worsened(before, [page("/", { lcp_ms: 1090 }), page("/new", { cls: 9 })]), []);
  assert.deepEqual(worsened(before, [page("/", { lcp_ms: null })]), []);
  assert.deepEqual(
    worsened(before, [page("/", { content_without_js_ratio: 0.8 })]).map(({ metric }) => metric),
    ["content_without_js_ratio"],
  );
});

test("calibration does not mix sites measured with and without analytics, and says which it was", () => {
  const measured = (analytics: boolean) => ({
    ...evaluateBudgets(loadBudgetConfig(), [page("/")]),
    measure_version: "1.1.0",
    analytics,
  });
  const set = (flags: boolean[]) =>
    flags.map((analytics, index) => ({ site: `s${index}`, runs: 3, report: measured(analytics) }));
  const all = calibrationVerdict(loadBudgetConfig(), set([true, true, true]));
  assert.deepEqual([all.met, all.analytics], [true, true]);
  assert.match(calibrationMarkdown(all, []), /with the analytics a production release carries/);
  const mixed = calibrationVerdict(loadBudgetConfig(), set([true, true, false]));
  assert.deepEqual([mixed.met, mixed.analytics], [false, false]);
  assert.match(mixed.reasons.join(), /different deliveries: with analytics \(s0, s1\) vs without/);
});
