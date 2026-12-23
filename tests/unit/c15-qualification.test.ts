// L9_META: layer=test, role=c15_qualification, status=active, version=1.0.0
//
// Campaign 15 L6: the release receipt binds security, performance and discoverability evidence to
// the build's dist digest, and reuses a performance measurement only when the same dist was
// measured under the same conditions. Production finalizes only a fully qualified release; an
// advisory performance breach (ADR-0025) is recorded and does not refuse it.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { calibrationMarkdown, calibrationVerdict } from "../../scripts/c15/calibration-verdict.js";
import { compile } from "../../scripts/validate-evidence-schemas.mjs";
import { hostingHeaderFindings } from "../../src/build-sandbox/postvalidate.js";
import { shellPolicy, vercelHeaderRules } from "../../src/build-sandbox/shell-policy.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  ACCESSIBILITY_REPORT_FILE,
  PERFORMANCE_REPORT_FILE,
  type QualificationRecord,
  qualificationRecord,
  validateQualificationRecord,
  writeHostingReport,
} from "../../src/pipeline/evidence/Qualification.js";
import { validateReleaseReceipt } from "../../src/pipeline/evidence/ReleaseReceipt.js";
import { PipelineRunner } from "../../src/pipeline/PipelineRunner.js";
import { PerformanceBudgetStage } from "../../src/stages/PerformanceBudgetStage.js";
import { qualificationRefusals } from "../../src/stages/ReleaseReceiptFinalizerStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import {
  type BudgetConfig,
  evaluateBudgets,
  loadBudgetConfig,
  type RouteMeasurement,
} from "../../src/validation/performance-budgets.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
  persistFixtureBuildProof,
} from "../helpers/siteFactoryFixture.js";

const fast = (overrides: Partial<RouteMeasurement["metrics"]> = {}): RouteMeasurement[] => [
  {
    route: "/",
    metrics: {
      lcp_ms: 900,
      cls: 0,
      total_blocking_time_ms: 0,
      initial_js_bytes: 0,
      page_bytes: 90_000,
      content_without_js_ratio: 1,
      ...overrides,
    },
    files: [{ file: "index.html", bytes: 90_000, runs: 1 }],
  },
];

async function builtContext(): Promise<BuildContext> {
  const ctx = fixtureContext();
  const assembly = fixtureAssemblyManifest(ctx);
  await ctx.evidenceStore.writeAssembly(assembly);
  await persistFixtureBuildProof(ctx, assembly.sourceDigest);
  // Per-client measurement cache: start each test from none.
  rmSync(resolve("build", "assets", ctx.clientId, "_cache", "performance"), {
    recursive: true,
    force: true,
  });
  return ctx;
}

const reportOf = (ctx: BuildContext) =>
  JSON.parse(readFileSync(resolve(ctx.evidenceStore.rootDir, PERFORMANCE_REPORT_FILE), "utf8"));

/** The committed budgets under advisory enforcement, for the tests of what advisory does. */
const advisoryConfig = (): BudgetConfig => ({ ...loadBudgetConfig(), enforcement: "advisory" });

test("the stage records the verdict bound to the dist, and reuses it for the same dist and conditions", async () => {
  const ctx = await builtContext();
  try {
    let measured = 0;
    const measure = async () => {
      measured += 1;
      return fast();
    };
    await new PerformanceBudgetStage(measure, advisoryConfig).run(ctx);
    const first = reportOf(ctx);
    assert.equal(first.status, "PASS");
    assert.equal(first.dist_digest, ctx.buildProof?.distDigest);
    assert.equal(first.reused, false);
    await new PerformanceBudgetStage(measure, advisoryConfig).run(ctx);
    assert.equal(measured, 1, "nothing relevant changed: the measurement is reused");
    assert.equal(reportOf(ctx).reused, true);
    // Budgets apply afresh to a reused measurement.
    const strict: BudgetConfig = {
      ...advisoryConfig(),
      budgets: { ...loadBudgetConfig().budgets, lcp_ms: 500 },
    };
    await new PerformanceBudgetStage(measure, () => strict).run(ctx);
    assert.equal(measured, 1);
    assert.equal(reportOf(ctx).status, "BREACH");
    // Other measurement conditions are a new measurement.
    const slower: BudgetConfig = {
      ...advisoryConfig(),
      conditions: { ...loadBudgetConfig().conditions, cpu_slowdown: 6 },
    };
    await new PerformanceBudgetStage(measure, () => slower).run(ctx);
    assert.equal(measured, 2);
  } finally {
    cleanupContext(ctx);
  }
});

test("an advisory breach is recorded and passes; a blocking breach refuses the build", async () => {
  const ctx = await builtContext();
  try {
    const slow = async () => fast({ lcp_ms: 4000 });
    await new PerformanceBudgetStage(slow, advisoryConfig).run(ctx);
    assert.equal(reportOf(ctx).status, "BREACH");
    assert.equal(reportOf(ctx).refuses_release, false);
    const blocking = (): BudgetConfig => ({ ...loadBudgetConfig(), enforcement: "blocking" });
    await assert.rejects(new PerformanceBudgetStage(slow, blocking).run(ctx), (error: unknown) => {
      assert.ok(error instanceof BuildError);
      assert.equal(error.code, "PERFORMANCE_BUDGET_FAILED");
      assert.match(error.message, /lcp_ms=4000/);
      return true;
    });
  } finally {
    cleanupContext(ctx);
  }
});

const blockingConfig = (): BudgetConfig => ({ ...loadBudgetConfig(), enforcement: "blocking" });

test("a measurement that cannot be taken is NOT_RUN with its reason; only blocking enforcement refuses", async () => {
  const ctx = await builtContext();
  try {
    const failing = async (): Promise<RouteMeasurement[]> => {
      throw new Error("page.goto: Timeout exceeded");
    };
    await new PerformanceBudgetStage(failing, advisoryConfig).run(ctx);
    assert.equal(reportOf(ctx).status, "NOT_RUN");
    assert.equal(reportOf(ctx).refuses_release, false);
    assert.match(reportOf(ctx).measurement_error, /Timeout exceeded/);
    await assert.rejects(
      new PerformanceBudgetStage(failing, blockingConfig).run(ctx),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "PERFORMANCE_BUDGET_FAILED" &&
        /NOT_RUN under blocking enforcement.*Timeout exceeded/.test(error.message),
    );
    assert.equal(reportOf(ctx).status, "NOT_RUN", "the refusal leaves its report");
    // Nothing was kept: the next build of the same dist measures.
    await new PerformanceBudgetStage(async () => fast(), advisoryConfig).run(ctx);
    assert.equal(reportOf(ctx).status, "PASS");
    assert.equal(reportOf(ctx).reused, false);
  } finally {
    cleanupContext(ctx);
  }
});

test("only a complete measurement is reused; an incomplete or truncated one is taken again", async () => {
  const ctx = await builtContext();
  try {
    let measured = 0;
    const measure = async () => {
      measured += 1;
      return fast(measured === 1 ? { lcp_ms: null } : {});
    };
    await new PerformanceBudgetStage(measure, advisoryConfig).run(ctx);
    assert.equal(reportOf(ctx).status, "NOT_RUN");
    await new PerformanceBudgetStage(measure, advisoryConfig).run(ctx);
    assert.equal(measured, 2, "a missing metric is measured again");
    assert.equal(reportOf(ctx).status, "PASS");

    const dir = resolve("build", "assets", ctx.clientId, "_cache", "performance");
    const [kept] = readdirSync(dir);
    assert.ok(kept);
    writeFileSync(join(dir, kept), '{"dist_digest": "');
    await new PerformanceBudgetStage(measure, advisoryConfig).run(ctx);
    assert.equal(measured, 3, "a truncated file is a miss, not a failure");
    await new PerformanceBudgetStage(measure, advisoryConfig).run(ctx);
    assert.equal(measured, 3);
    assert.equal(reportOf(ctx).reused, true);
  } finally {
    cleanupContext(ctx);
  }
});

test("a measurement without its file list is not kept, so it is taken again", async () => {
  const ctx = await builtContext();
  try {
    let measured = 0;
    const withoutFiles = async () => {
      measured += 1;
      return fast().map(({ files: _files, ...route }) => route);
    };
    await new PerformanceBudgetStage(withoutFiles, advisoryConfig).run(ctx);
    assert.equal(reportOf(ctx).status, "PASS", "the budgets still judge the metrics");
    await new PerformanceBudgetStage(withoutFiles, advisoryConfig).run(ctx);
    assert.equal(measured, 2, "a measurement from before the file list is taken again");
    assert.equal(reportOf(ctx).reused, false);
    const complete = async () => {
      measured += 1;
      return fast();
    };
    await new PerformanceBudgetStage(complete, advisoryConfig).run(ctx);
    await new PerformanceBudgetStage(complete, advisoryConfig).run(ctx);
    assert.equal(measured, 3, "a complete measurement is kept and reused");
    assert.deepEqual(reportOf(ctx).routes[0].files, fast()[0]?.files);
  } finally {
    cleanupContext(ctx);
  }
});

test("a resume judges again: the runner re-runs the stage and the current enforcement applies", async () => {
  process.env.BUILD_DB_PATH = join(mkdtempSync(join(tmpdir(), "c15-resume-")), "build.db");
  const ctx = await builtContext();
  const run = async (config: () => BudgetConfig): Promise<unknown> => {
    ctx.stageResults = new Map();
    try {
      await new PipelineRunner([], ["performance-budget"])
        .register(new PerformanceBudgetStage(async () => fast({ lcp_ms: 4000 }), config))
        .run(ctx);
    } catch (error) {
      return error;
    }
  };
  try {
    ctx.resume = false;
    assert.equal(await run(advisoryConfig), undefined);
    ctx.resume = true;
    rmSync(resolve(ctx.evidenceStore.rootDir, PERFORMANCE_REPORT_FILE));
    assert.equal(await run(advisoryConfig), undefined);
    assert.equal(reportOf(ctx).status, "BREACH", "a missing report is written again");
    assert.match(String(await run(blockingConfig)), /blocking enforcement/);
  } finally {
    cleanupContext(ctx);
  }
});

function project(root: string, withHeaders = true): string {
  const dir = join(root, "project");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "vercel.json"),
    JSON.stringify({ headers: withHeaders ? vercelHeaderRules(shellPolicy()) : [] }),
  );
  return dir;
}

/** The evidence a qualified build leaves: the realization's hosting report, perf, discoverability. */
function evidence(
  root: string,
  perf: Record<string, unknown> | undefined,
  discoverability = "PASS",
  hosting: "with headers" | "without headers" | "none" = "with headers",
) {
  const dir = join(root, "evidence");
  mkdirSync(dir, { recursive: true });
  if (hosting !== "none") {
    const tree = project(root, hosting === "with headers");
    writeHostingReport(dir, tree, hostingHeaderFindings(tree, shellPolicy().header));
  }
  if (perf) writeFileSync(join(dir, PERFORMANCE_REPORT_FILE), JSON.stringify(perf));
  writeFileSync(
    join(dir, ACCESSIBILITY_REPORT_FILE),
    JSON.stringify({
      status: "PASS",
      enforcement: "advisory",
      refuses_release: false,
      summary: { violations: 0, undecided_contrast: 0, undecided_other: 0 },
      dist_digest: DIST,
      reused: false,
    }),
  );
  writeFileSync(
    join(dir, "discoverability-report.json"),
    JSON.stringify({ status: discoverability, contract_version: "1.3.0" }),
  );
  return dir;
}

const DIST = "d".repeat(64);
const perfReport = (overrides: Record<string, unknown> = {}) => ({
  schema: "website-bot.performance-report/v1",
  status: "PASS",
  enforcement: "advisory",
  refuses_release: false,
  dist_digest: DIST,
  conditions_digest: "c".repeat(64),
  reused: false,
  ...overrides,
});

test("the record is qualified only when every component passed on this release's dist", () => {
  const root = join("build", "test-c15-qualification");
  rmSync(root, { recursive: true, force: true });
  try {
    const ok = qualificationRecord({
      distDigest: DIST,
      evidenceRoot: evidence(root, perfReport()),
    });
    assert.equal(ok.status, "qualified", ok.reasons.join("; "));
    assert.equal(ok.discoverability.status, "PASS");

    const elsewhere = qualificationRecord({
      distDigest: DIST,
      evidenceRoot: evidence(root, perfReport({ dist_digest: "e".repeat(64) })),
    });
    assert.equal(elsewhere.status, "not_qualified");
    assert.match(elsewhere.reasons.join(), /measured dist eeeeeeeeeeee is not this release's/);

    const bare = qualificationRecord({
      distDigest: DIST,
      evidenceRoot: evidence(join(root, "bare"), undefined, "FAIL", "without headers"),
    });
    assert.equal(bare.hosting.status, "FAIL");
    assert.deepEqual(
      bare.reasons.map((reason) => reason.split(":")[0]),
      ["hosting", "performance", "discoverability"],
    );

    const unrealized = qualificationRecord({
      distDigest: DIST,
      evidenceRoot: evidence(join(root, "unrealized"), perfReport(), "PASS", "none"),
    });
    assert.equal(unrealized.hosting.status, "MISSING", "no realization verdict is not a pass");
    assert.equal(unrealized.status, "not_qualified");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const record = (overrides: Partial<QualificationRecord> = {}): QualificationRecord => ({
  schema: "website-bot.qualification/v1",
  dist_digest: DIST,
  status: "qualified",
  reasons: [],
  hosting: { status: "PASS", findings: [] },
  performance: {
    status: "PASS",
    enforcement: "advisory",
    refuses_release: false,
    report_sha256: "a".repeat(64),
    conditions_digest: "c".repeat(64),
    reused: false,
  },
  deployment_probe: { status: "PASS", report_sha256: "b".repeat(64) },
  discoverability: { status: "PASS", contract_version: "1.3.0", report_sha256: "f".repeat(64) },
  ...overrides,
});

test("a record is refused when a component is absent or did not pass and no reason says so", () => {
  validateQualificationRecord(record());
  const performance = record().performance as object;
  const contradictions: Array<[Partial<QualificationRecord>, RegExp]> = [
    [{ hosting: { status: "FAIL", findings: ["x"] } }, /no reason for hosting FAIL/],
    [
      { performance: { ...performance, status: "BREACH" } as QualificationRecord["performance"] },
      /no reason for performance BREACH/,
    ],
    [
      { deployment_probe: { status: "NOT_RUN", report_sha256: "b".repeat(64) } },
      /no reason for deployment probe NOT_RUN/,
    ],
    [
      { discoverability: { status: "MISSING", detail: "none" } },
      /no reason for discoverability MISSING/,
    ],
    [{ performance: undefined }, /no performance component/],
    [
      {
        status: "not_qualified",
        reasons: ["hosting: x"],
        discoverability: { status: "FAIL" },
      } as Partial<QualificationRecord>,
      /no reason for discoverability FAIL/,
    ],
  ];
  for (const [overrides, message] of contradictions)
    assert.throws(() => validateQualificationRecord(record(overrides)), message);
});

test("the finalizer: advisory breaches pass, blocking ones refuse, production needs everything", () => {
  assert.deepEqual(qualificationRefusals(undefined, false), [
    "no qualification record bound to its dist",
  ]);
  assert.deepEqual(qualificationRefusals(record(), true), []);
  const advisoryBreach = record({
    status: "not_qualified",
    reasons: ["performance: BREACH (advisory)"],
    performance: {
      ...(record().performance as object),
      status: "BREACH",
    } as QualificationRecord["performance"],
  });
  assert.deepEqual(
    qualificationRefusals(advisoryBreach, true),
    [],
    "ADR-0025: recorded, not refused",
  );
  const blocking = record({
    performance: {
      ...(record().performance as object),
      status: "BREACH",
      enforcement: "blocking",
      refuses_release: true,
    } as QualificationRecord["performance"],
  });
  assert.match(qualificationRefusals(blocking, false)[0] ?? "", /blocking enforcement/);
  const unprobed = record({ deployment_probe: undefined });
  assert.deepEqual(qualificationRefusals(unprobed, false), [], "a preview needs no probe");
  assert.deepEqual(qualificationRefusals(unprobed, true), [
    "production release is not qualified: deployment probe: absent",
  ]);
  const protectedPreview = record({
    status: "not_qualified",
    reasons: ["deployment probe: NOT_RUN (protected)"],
    deployment_probe: {
      status: "NOT_RUN",
      report_sha256: "b".repeat(64),
      not_run_reason: "protected",
    },
  });
  assert.equal(qualificationRefusals(protectedPreview, true).length, 1);
});

test("the receipt stage binds a qualification to the build's dist; another dist is invalid", async () => {
  const ctx = await builtContext();
  try {
    ctx.mode = "local-proof";
    await new PerformanceBudgetStage(async () => fast(), advisoryConfig).run(ctx);
    await new ReleaseReceiptStage().run(ctx);
    const receipt = ctx.releaseReceipt;
    assert.ok(receipt?.qualification, "the receipt carries a qualification");
    assert.equal(receipt.qualification.dist_digest, receipt.correlation.dist_digest);
    assert.equal(receipt.qualification.performance.status, "PASS");
    validateReleaseReceipt(receipt);
    // The published schema describes the receipt the stage writes, qualification included.
    const schema = compile(JSON.parse(readFileSync("schemas/release-receipt.schema.json", "utf8")));
    const written = JSON.parse(JSON.stringify(receipt));
    assert.equal(schema(written).error, null);
    written.qualification.hosting.status = "UNKNOWN";
    assert.match(schema(written).error ?? "", /qualification\.hosting\.status/);
    const tampered = structuredClone(receipt);
    if (tampered.qualification) tampered.qualification.dist_digest = "e".repeat(64);
    assert.throws(() => validateReleaseReceipt(tampered), /qualification is bound to another dist/);
  } finally {
    cleanupContext(ctx);
  }
});

test("calibration: three sites at three runs that all pass may become blocking; anything less stays advisory", () => {
  const config = loadBudgetConfig();
  const pass = evaluateBudgets(config, fast());
  const slow = evaluateBudgets(config, fast({ lcp_ms: 1900 }));
  const site = (name: string, runs: number, report = pass) => ({
    site: name,
    runs,
    report: { ...report, measure_version: "1.1.0" },
  });
  assert.equal(
    calibrationVerdict(config, [site("a", 3), site("b", 3), site("c", 3)]).recommendation,
    "may_become_blocking",
  );
  const two = calibrationVerdict(config, [site("a", 3), site("b", 3), site("c", 1)]);
  assert.equal(two.met, false, "a single-run site does not count");
  assert.match(two.reasons[0] ?? "", /2 site\(s\) measured 3\+ times; 3 required/);
  const breach = calibrationVerdict(config, [site("a", 3), site("b", 3), site("c", 3, slow)]);
  assert.equal(breach.recommendation, "stays_advisory");
  assert.match(breach.reasons.join(), /c: BREACH \(\/ lcp_ms=1900 \(limit 1800\)\)/);
});

test("calibration compares like with like: one procedure, one set of conditions, one Playwright", () => {
  const config = loadBudgetConfig();
  const pass = evaluateBudgets(config, fast());
  const measured = (name: string, extra: Record<string, unknown> = {}) => ({
    site: name,
    runs: 3,
    report: {
      ...pass,
      measure_version: "1.1.0",
      environment: { browser: "chromium 1", playwright: "1.58.0" },
      ...extra,
    },
  });
  const same = calibrationVerdict(config, [measured("a"), measured("b"), measured("c")]);
  assert.equal(same.met, true, same.reasons.join("; "));
  assert.equal(same.measure_version, "1.1.0");
  assert.deepEqual(same.sites[0]?.environment, { browser: "chromium 1", playwright: "1.58.0" });
  const summary = calibrationMarkdown(
    same,
    ["a", "b", "c"].map((name) => ({ site: name, report: measured(name).report })),
  );
  assert.match(summary, /Criterion met: may_become_blocking/);
  assert.match(summary, /\| a \| 3 \| PASS \| 900 \| 90000 \| chromium 1 \| \? \|/);

  const procedures = calibrationVerdict(config, [
    measured("a"),
    measured("b"),
    measured("c", { measure_version: "1.0.0" }),
  ]);
  assert.equal(procedures.recommendation, "stays_advisory");
  assert.equal(procedures.measure_version, null);
  assert.match(
    procedures.reasons.join(),
    /different procedures: 1\.1\.0 \(a, b\) vs 1\.0\.0 \(c\)/,
  );

  const unnamed = calibrationVerdict(config, [
    measured("a"),
    measured("b"),
    measured("c", { measure_version: undefined }),
  ]);
  assert.equal(unnamed.met, false);
  assert.match(unnamed.reasons.join(), /c: the report names no measure_version/);

  const slower = { ...pass.conditions, cpu_slowdown: pass.conditions.cpu_slowdown + 1 };
  const conditions = calibrationVerdict(config, [
    measured("a"),
    measured("b"),
    measured("c", { conditions: slower }),
  ]);
  assert.equal(conditions.met, false);
  assert.match(conditions.reasons.join(), /different conditions: .* \(a, b\) vs .* \(c\)/);

  const drivers = calibrationVerdict(config, [
    measured("a"),
    measured("b"),
    measured("c", { environment: { browser: "chromium 2", playwright: "1.59.0" } }),
  ]);
  assert.equal(drivers.met, false);
  assert.match(
    drivers.reasons.join(),
    /different Playwright: playwright 1\.58\.0 \(a, b\) vs playwright 1\.59\.0 \(c\)/,
  );
});
